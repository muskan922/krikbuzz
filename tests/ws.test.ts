import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../src/server/app.js';
import { openDatabase, type SqliteDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/migrations.js';
import { createSqliteRepositories } from '../src/server/db/repositories/index.js';
import { AuthService } from '../src/server/services/authService.js';
import { BallSimulator, DEMO_MATCH_ID } from '../src/server/services/ballSimulator.js';
import { InMemoryLiveEventHub } from '../src/server/ws/hub.js';
import {
  LiveWebSocketServer,
  WS_CLOSE_INVALID_PARAMS,
  WS_CLOSE_MATCH_NOT_FOUND,
} from '../src/server/ws/wsServer.js';
import type { BallEvent, WsErrorMessage } from '../src/shared/types.js';

function waitForOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onOpen = () => {
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      ws.off('open', onOpen);
      ws.off('error', onError);
    };
    ws.on('open', onOpen);
    ws.on('error', onError);
  });
}

function collectMessages<T = unknown>(ws: WebSocket, count: number, timeoutMs = 2000): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const items: T[] = [];
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${count} messages (received ${items.length}).`));
    }, timeoutMs);

    const onMessage = (data: WebSocket.RawData) => {
      items.push(JSON.parse(data.toString('utf8')) as T);
      if (items.length >= count) {
        cleanup();
        resolve(items);
      }
    };

    const onClose = () => {
      cleanup();
      reject(new Error(`Socket closed before receiving ${count} messages (received ${items.length}).`));
    };

    const cleanup = () => {
      clearTimeout(timer);
      ws.off('message', onMessage);
      ws.off('close', onClose);
    };

    ws.on('message', onMessage);
    ws.on('close', onClose);
  });
}

function waitForClose(ws: WebSocket, timeoutMs = 2000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Timed out waiting for WebSocket close.'));
    }, timeoutMs);

    ws.once('close', (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString('utf8') });
    });
  });
}

describe('LiveWebSocketServer (Part 2)', () => {
  let db: SqliteDatabase;
  let server: http.Server;
  let hub: InMemoryLiveEventHub;
  let simulator: BallSimulator;
  let wsServer: LiveWebSocketServer;
  let wsBaseUrl: string;
  let openSockets: WebSocket[];

  async function startTestServer(options?: {
    heartbeatIntervalMs?: number;
    beforeReplayQuery?: (matchId: string, sinceSeq: number) => void;
  }) {
    db = openDatabase(':memory:');
    runMigrations(db);
    const repos = createSqliteRepositories(db);
    const authService = new AuthService(repos, {
      jwtSecret: 'test-ws-secret-key',
      jwtExpiresIn: '1h',
      bcryptRounds: 4,
    });
    hub = new InMemoryLiveEventHub();
    simulator = new BallSimulator(repos, {
      intervalMs: 2500,
      oversPerInnings: 20,
      onBall: (ball) => hub.publishBall(ball),
    });
    simulator.ensureDemoMatch();

    const app = createApp({
      repos,
      authService,
      simulator,
      clientDistDir: '/nonexistent-dist-for-ws-tests',
    });
    server = http.createServer(app);
    wsServer = new LiveWebSocketServer({
      server,
      repos,
      hub,
      path: '/ws',
      heartbeatIntervalMs: options?.heartbeatIntervalMs ?? 30_000,
      beforeReplayQuery: options?.beforeReplayQuery,
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;
  }

  function trackSocket(url: string): WebSocket {
    const ws = new WebSocket(url);
    openSockets.push(ws);
    return ws;
  }

  beforeEach(async () => {
    openSockets = [];
    await startTestServer();
  });

  afterEach(async () => {
    simulator.stop();
    for (const ws of openSockets) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    }
    await wsServer.close();
    hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('1. WebSocket client receives live balls with exact ball event contract', async () => {
    const ws = trackSocket(`${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=0`);
    await waitForOpen(ws);

    const promise = collectMessages<BallEvent>(ws, 2);
    simulator.simulateNextBall(DEMO_MATCH_ID);
    simulator.simulateNextBall(DEMO_MATCH_ID);

    const received = await promise;
    expect(received.map((b) => b.seq)).toEqual([1, 2]);
    expect(received[0]).toMatchObject({
      type: 'ball',
      seq: 1,
      matchId: DEMO_MATCH_ID,
      innings: 1,
      over: 0,
      ballInOver: 1,
      legalBall: expect.any(Boolean),
      runs: expect.any(Number),
      extraRuns: expect.any(Number),
      wicket: expect.any(Boolean),
      batter: expect.any(String),
      bowler: expect.any(String),
      commentary: expect.any(String),
      score: {
        runs: expect.any(Number),
        wickets: expect.any(Number),
        overs: expect.any(String),
        legalBalls: expect.any(Number),
        runRate: expect.any(Number),
      },
      createdAt: expect.any(String),
    });
  });

  it('2. Client connecting with since receives only missed balls in ascending order', async () => {
    for (let i = 0; i < 5; i += 1) {
      simulator.simulateNextBall(DEMO_MATCH_ID);
    }

    const ws = trackSocket(`${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=2`);
    const replayed = await collectMessages<BallEvent>(ws, 3);

    expect(replayed.map((b) => b.seq)).toEqual([3, 4, 5]);
  });

  it('3. Replay followed by live balls has no gaps or duplicates even under concurrent ball creation', async () => {
    // Restart server with a hook that simulates a ball right between subscribing and reading replay rows.
    await wsServer.close();
    hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();

    let triggeredRaceBall = false;
    await startTestServer({
      beforeReplayQuery: () => {
        if (!triggeredRaceBall) {
          triggeredRaceBall = true;
          // Ball #4 is persisted and broadcast DURING replay!
          simulator.simulateNextBall(DEMO_MATCH_ID);
        }
      },
    });

    simulator.simulateNextBall(DEMO_MATCH_ID); // #1
    simulator.simulateNextBall(DEMO_MATCH_ID); // #2
    simulator.simulateNextBall(DEMO_MATCH_ID); // #3

    const ws = trackSocket(`${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=1`);
    // Expect #2, #3 (stored), #4 (created during replay -> deduped), #5 & #6 (live after transition).
    const allPromise = collectMessages<BallEvent>(ws, 5);
    await waitForOpen(ws);

    simulator.simulateNextBall(DEMO_MATCH_ID); // #5
    simulator.simulateNextBall(DEMO_MATCH_ID); // #6

    const received = await allPromise;
    expect(received.map((b) => b.seq)).toEqual([2, 3, 4, 5, 6]);
  });

  it('4. Invalid matchId, unknown match, invalid since, and malformed messages are handled safely', async () => {
    // Invalid since
    const badSince = trackSocket(`${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=-5`);
    const badSinceErrPromise = collectMessages<WsErrorMessage>(badSince, 1);
    const badSinceClosePromise = waitForClose(badSince);
    const [badSinceMsg] = await badSinceErrPromise;
    const badSinceClose = await badSinceClosePromise;
    expect(badSinceMsg.type).toBe('error');
    expect(badSinceClose.code).toBe(WS_CLOSE_INVALID_PARAMS);

    // Invalid matchId characters
    const badId = trackSocket(`${wsBaseUrl}?matchId=bad/id!&since=0`);
    const badIdErrPromise = collectMessages<WsErrorMessage>(badId, 1);
    const badIdClosePromise = waitForClose(badId);
    const [badIdMsg] = await badIdErrPromise;
    const badIdClose = await badIdClosePromise;
    expect(badIdMsg.type).toBe('error');
    expect(badIdClose.code).toBe(WS_CLOSE_INVALID_PARAMS);

    // Unknown match
    const missingMatch = trackSocket(`${wsBaseUrl}?matchId=nonexistent&since=0`);
    const missingErrPromise = collectMessages<WsErrorMessage>(missingMatch, 1);
    const missingClosePromise = waitForClose(missingMatch);
    const [missingMsg] = await missingErrPromise;
    const missingClose = await missingClosePromise;
    expect(missingMsg.type).toBe('error');
    expect(missingClose.code).toBe(WS_CLOSE_MATCH_NOT_FOUND);

    // Malformed message on valid connection returns error without killing server or socket
    const valid = trackSocket(`${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=0`);
    await waitForOpen(valid);
    const malformedErrPromise = collectMessages<WsErrorMessage>(valid, 1);
    valid.send('{not-valid-json');
    const [malformedErr] = await malformedErrPromise;
    expect(malformedErr.type).toBe('error');

    const liveAfterMalformed = collectMessages<BallEvent>(valid, 1);
    simulator.simulateNextBall(DEMO_MATCH_ID);
    const [ball] = await liveAfterMalformed;
    expect(ball.seq).toBe(1);
  });

  it('5. Fifty simultaneous WebSocket clients all receive a simulated ball within 1 second', async () => {
    const clientCount = 50;
    const sockets = Array.from({ length: clientCount }, () =>
      trackSocket(`${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=0`)
    );
    await Promise.all(sockets.map(waitForOpen));

    const receivePromises = sockets.map((ws) => collectMessages<BallEvent>(ws, 1, 1000));
    const startedAt = Date.now();
    const emitted = simulator.simulateNextBall(DEMO_MATCH_ID);
    const results = await Promise.all(receivePromises);
    const elapsedMs = Date.now() - startedAt;

    expect(elapsedMs).toBeLessThan(1000);
    expect(results).toHaveLength(clientCount);
    for (const [ball] of results) {
      expect(ball).toEqual(emitted);
    }
  });
});
