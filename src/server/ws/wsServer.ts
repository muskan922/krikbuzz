import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { z } from 'zod';
import type { BallEvent, WsErrorMessage, WsServerMessage } from '../../shared/types.js';
import type { Repositories } from '../db/repositories/types.js';
import { toBallEvent } from '../services/scoring.js';
import type { LiveEventHub } from './hub.js';

export const WS_CLOSE_INVALID_PARAMS = 4400;
export const WS_CLOSE_MATCH_NOT_FOUND = 4404;

const matchIdSchema = z
  .string()
  .trim()
  .min(1, 'Query parameter "matchId" is required.')
  .max(64, 'Query parameter "matchId" is too long.')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Query parameter "matchId" contains invalid characters.');

const sinceSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'Query parameter "since" must be a non-negative integer.')
  .transform((value) => Number.parseInt(value, 10))
  .refine((value) => Number.isSafeInteger(value) && value >= 0, {
    message: 'Query parameter "since" must be a non-negative safe integer.',
  });

interface QueuedDelivery {
  payload: string;
  event: WsServerMessage;
}

interface ClientConnection {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  state: 'replaying' | 'live';
  lastSentSeq: number;
  queue: QueuedDelivery[];
  unsubscribe: (() => void) | null;
}

export interface LiveWebSocketServerOptions {
  server: HttpServer;
  repos: Repositories;
  hub: LiveEventHub;
  path?: string;
  heartbeatIntervalMs?: number;
  /** Optional hook invoked right before reading replay balls (used in race tests). */
  beforeReplayQuery?: (matchId: string, sinceSeq: number) => void;
}

function sendJsonError(ws: WebSocket, code: number, error: string, closeCode: number): void {
  if (ws.readyState === WebSocket.OPEN) {
    const body: WsErrorMessage = { type: 'error', code, error };
    ws.send(JSON.stringify(body));
    ws.close(closeCode, error.slice(0, 120));
  }
}

function parseConnectionParams(requestUrl: string | undefined):
  | { ok: true; matchId: string; sinceSeq: number }
  | { ok: false; code: number; closeCode: number; error: string } {
  let url: URL;
  try {
    url = new URL(requestUrl ?? '/', 'http://localhost');
  } catch {
    return { ok: false, code: 400, closeCode: WS_CLOSE_INVALID_PARAMS, error: 'Invalid WebSocket URL.' };
  }

  const rawMatchId = url.searchParams.get('matchId');
  const matchIdResult = matchIdSchema.safeParse(rawMatchId ?? '');
  if (!matchIdResult.success) {
    return {
      ok: false,
      code: 400,
      closeCode: WS_CLOSE_INVALID_PARAMS,
      error: matchIdResult.error.issues[0]?.message ?? 'Invalid "matchId" query parameter.',
    };
  }

  const rawSince = url.searchParams.get('since');
  let sinceSeq = 0;
  if (rawSince !== null) {
    const sinceResult = sinceSchema.safeParse(rawSince);
    if (!sinceResult.success) {
      return {
        ok: false,
        code: 400,
        closeCode: WS_CLOSE_INVALID_PARAMS,
        error: sinceResult.error.issues[0]?.message ?? 'Invalid "since" query parameter.',
      };
    }
    sinceSeq = sinceResult.data;
  }

  return { ok: true, matchId: matchIdResult.data, sinceSeq };
}

export class LiveWebSocketServer {
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<ClientConnection>();
  private readonly heartbeatTimer: NodeJS.Timeout;
  private readonly wsPath: string;
  private readonly upgradeHandler: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

  constructor(private readonly options: LiveWebSocketServerOptions) {
    this.wsPath = options.path ?? '/ws';
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: 16 * 1024,
    });

    this.upgradeHandler = (req, socket, head) => {
      let pathname = '';
      try {
        pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      } catch {
        socket.destroy();
        return;
      }

      if (pathname !== this.wsPath) {
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    };

    options.server.on('upgrade', this.upgradeHandler);
    this.wss.on('connection', (ws, req) => this.handleConnection(ws, req));

    const heartbeatMs = options.heartbeatIntervalMs ?? 30_000;
    this.heartbeatTimer = setInterval(() => this.runHeartbeat(), heartbeatMs);
    this.heartbeatTimer.unref?.();
  }

  activeClientCount(): number {
    return this.clients.size;
  }

  close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    this.options.server.off('upgrade', this.upgradeHandler);

    for (const client of this.clients) {
      this.cleanupClient(client);
      if (client.ws.readyState === WebSocket.OPEN || client.ws.readyState === WebSocket.CONNECTING) {
        client.ws.terminate();
      }
    }

    return new Promise((resolve) => {
      this.wss.close(() => resolve());
    });
  }

  private runHeartbeat(): void {
    for (const client of this.clients) {
      if (!client.isAlive) {
        this.cleanupClient(client);
        client.ws.terminate();
        continue;
      }

      client.isAlive = false;
      try {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      } catch {
        this.cleanupClient(client);
        client.ws.terminate();
      }
    }
  }

  private cleanupClient(client: ClientConnection): void {
    if (client.unsubscribe) {
      client.unsubscribe();
      client.unsubscribe = null;
    }
    client.queue.length = 0;
    this.clients.delete(client);
  }

  private handleClientMessage(ws: WebSocket, raw: RawData): void {
    let text = '';
    if (typeof raw === 'string') {
      text = raw;
    } else if (Buffer.isBuffer(raw)) {
      text = raw.toString('utf8');
    } else if (Array.isArray(raw)) {
      text = Buffer.concat(raw).toString('utf8');
    } else {
      text = Buffer.from(raw).toString('utf8');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      if (ws.readyState === WebSocket.OPEN) {
        const body: WsErrorMessage = { type: 'error', code: 400, error: 'Malformed JSON message.' };
        ws.send(JSON.stringify(body));
      }
      return;
    }

    if (typeof parsed !== 'object' || parsed === null || !('type' in parsed)) {
      if (ws.readyState === WebSocket.OPEN) {
        const body: WsErrorMessage = { type: 'error', code: 400, error: 'Unsupported message format.' };
        ws.send(JSON.stringify(body));
      }
    }
  }

  private sendPayload(client: ClientConnection, payload: string): boolean {
    if (client.ws.readyState !== WebSocket.OPEN) return false;
    try {
      client.ws.send(payload);
      return true;
    } catch {
      this.cleanupClient(client);
      return false;
    }
  }

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    const parsed = parseConnectionParams(req.url);
    if (!parsed.ok) {
      sendJsonError(ws, parsed.code, parsed.error, parsed.closeCode);
      return;
    }

    const match = this.options.repos.matches.findById(parsed.matchId);
    if (!match) {
      sendJsonError(
        ws,
        404,
        `Match "${parsed.matchId}" was not found.`,
        WS_CLOSE_MATCH_NOT_FOUND
      );
      return;
    }

    const client: ClientConnection = {
      ws,
      matchId: parsed.matchId,
      isAlive: true,
      state: 'replaying',
      lastSentSeq: parsed.sinceSeq,
      queue: [],
      unsubscribe: null,
    };

    this.clients.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (data) => {
      this.handleClientMessage(ws, data);
    });

    ws.on('close', () => {
      this.cleanupClient(client);
    });

    ws.on('error', () => {
      this.cleanupClient(client);
    });

    // Subscribe BEFORE querying stored replay balls so any concurrent live ball
    // is captured in client.queue and flushed strictly after replay without gaps.
    client.unsubscribe = this.options.hub.subscribe(client.matchId, (payload, event) => {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.cleanupClient(client);
        return;
      }

      if (client.state === 'replaying') {
        client.queue.push({ payload, event });
        return;
      }

      if (event.type === 'ball') {
        if (event.seq <= client.lastSentSeq) return;
        client.lastSentSeq = event.seq;
      }
      this.sendPayload(client, payload);
    });

    try {
      this.options.beforeReplayQuery?.(client.matchId, parsed.sinceSeq);

      const storedBalls = this.options.repos.balls.findSince(client.matchId, parsed.sinceSeq);
      for (const record of storedBalls) {
        if (client.ws.readyState !== WebSocket.OPEN) {
          this.cleanupClient(client);
          return;
        }
        const event = toBallEvent(record);
        if (event.seq <= client.lastSentSeq) continue;
        client.lastSentSeq = event.seq;
        if (!this.sendPayload(client, JSON.stringify(event))) {
          return;
        }
      }

      // Drain any live balls queued during replay in ascending seq order (deduped),
      // followed by any non-ball events (chat, leaderboard) received during replay.
      if (client.queue.length > 0) {
        const queuedBalls: Array<{ payload: string; event: BallEvent }> = [];
        const queuedOther: QueuedDelivery[] = [];
        for (const item of client.queue) {
          if (item.event.type === 'ball') {
            queuedBalls.push({ payload: item.payload, event: item.event });
          } else {
            queuedOther.push(item);
          }
        }
        queuedBalls.sort((a, b) => a.event.seq - b.event.seq);
        for (const item of queuedBalls) {
          if (item.event.seq <= client.lastSentSeq) continue;
          client.lastSentSeq = item.event.seq;
          if (!this.sendPayload(client, item.payload)) {
            return;
          }
        }
        for (const item of queuedOther) {
          if (!this.sendPayload(client, item.payload)) {
            return;
          }
        }
        client.queue.length = 0;
      }

      client.state = 'live';
    } catch (err) {
      console.error('[ws] Replay failed:', err);
      this.cleanupClient(client);
      sendJsonError(ws, 500, 'Failed to replay match deliveries.', 1011);
    }
  }
}
