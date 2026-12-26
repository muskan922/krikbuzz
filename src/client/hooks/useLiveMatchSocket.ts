import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BallEvent,
  ChatEvent,
  InningsSummaryEvent,
  LeaderboardEvent,
  WsServerMessage,
} from '../../shared/types.js';
import {
  clearMatchCache,
  loadCachedBalls,
  loadLastSeq,
  saveCachedBalls,
  saveLastSeq,
} from '../storage.js';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

const MAX_KEPT_BALLS = 240;
const BASE_RETRY_MS = 1000;
const MAX_RETRY_MS = 15_000;

function buildWsUrl(matchId: string, sinceSeq: number): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({
    matchId,
    since: String(Math.max(0, Math.trunc(sinceSeq))),
  });
  return `${protocol}//${window.location.host}/ws?${params.toString()}`;
}

export interface UseLiveMatchSocketResult {
  balls: BallEvent[];
  lastSeq: number;
  latestBallSeq: number | null;
  connectionState: ConnectionState;
  socketError: string | null;
  reconnectAttempt: number;
  reconnectNow: () => void;
}

export interface LiveSocketCallbacks {
  onBallReceived?: (ball: BallEvent) => void;
  onChatReceived?: (message: ChatEvent) => void;
  onLeaderboardReceived?: (event: LeaderboardEvent) => void;
  onInningsSummaryReceived?: (event: InningsSummaryEvent) => void;
}

export function useLiveMatchSocket(
  matchId: string | null,
  serverKnownLastSeq: number | null,
  callbacks: LiveSocketCallbacks = {}
): UseLiveMatchSocketResult {
  const [balls, setBalls] = useState<BallEvent[]>(() => (matchId ? loadCachedBalls(matchId) : []));
  const [lastSeq, setLastSeq] = useState<number>(() => (matchId ? loadLastSeq(matchId) : 0));
  const [latestBallSeq, setLatestBallSeq] = useState<number | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [socketError, setSocketError] = useState<string | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [connectNonce, setConnectNonce] = useState(0);

  const lastSeqRef = useRef<number>(lastSeq);
  const seenSeqsRef = useRef<Set<number>>(new Set(balls.map((ball) => ball.seq)));
  const attemptRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const resetForFreshReplay = useCallback((id: string) => {
    clearMatchCache(id);
    lastSeqRef.current = 0;
    seenSeqsRef.current = new Set();
    setLastSeq(0);
    setBalls([]);
    setLatestBallSeq(null);
  }, []);

  // If the server DB was reset and now has a smaller max seq than localStorage,
  // clear stale cache so the client replays cleanly from seq 0.
  useEffect(() => {
    if (!matchId || serverKnownLastSeq === null) return;
    if (serverKnownLastSeq < lastSeqRef.current) {
      resetForFreshReplay(matchId);
      setConnectNonce((n) => n + 1);
    }
  }, [matchId, serverKnownLastSeq, resetForFreshReplay]);

  const reconnectNow = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    attemptRef.current = 0;
    setReconnectAttempt(0);
    setConnectNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!matchId) {
      setConnectionState('offline');
      return;
    }

    let disposed = false;

    const clearTimer = () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      const attempt = attemptRef.current;
      attemptRef.current += 1;
      setReconnectAttempt(attemptRef.current);

      const expDelay = Math.min(BASE_RETRY_MS * 2 ** attempt, MAX_RETRY_MS);
      const jitter = Math.round(Math.random() * 250);
      const delay = Math.min(expDelay + jitter, MAX_RETRY_MS);

      setConnectionState('reconnecting');
      clearTimer();
      retryTimerRef.current = window.setTimeout(() => {
        connect();
      }, delay);
    };

    const connect = () => {
      if (disposed) return;
      setConnectionState(attemptRef.current > 0 ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(buildWsUrl(matchId, lastSeqRef.current));
      socketRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attemptRef.current = 0;
        setReconnectAttempt(0);
        setConnectionState('live');
        setSocketError(null);
      };

      ws.onmessage = (event) => {
        if (disposed || typeof event.data !== 'string') return;

        let msg: WsServerMessage;
        try {
          msg = JSON.parse(event.data) as WsServerMessage;
        } catch {
          return;
        }

        if (msg.type === 'error') {
          setSocketError(msg.error);
          return;
        }

        if (msg.type === 'chat') {
          callbacksRef.current.onChatReceived?.(msg);
          return;
        }

        if (msg.type === 'leaderboard') {
          callbacksRef.current.onLeaderboardReceived?.(msg);
          return;
        }

        if (msg.type === 'innings_summary') {
          callbacksRef.current.onInningsSummaryReceived?.(msg);
          return;
        }

        if (msg.type === 'commentary') {
          setBalls((prev) => {
            const idx = prev.findIndex((item) => item.seq === msg.seq);
            if (idx === -1) return prev;
            if (prev[idx].commentary === msg.commentary) return prev;
            const next = [...prev];
            next[idx] = { ...next[idx], commentary: msg.commentary };
            saveCachedBalls(matchId, next);
            return next;
          });
          return;
        }

        if (msg.type !== 'ball') return;

        // Ignore older or duplicate deliveries strictly by seq.
        if (msg.seq <= lastSeqRef.current || seenSeqsRef.current.has(msg.seq)) {
          return;
        }

        seenSeqsRef.current.add(msg.seq);
        lastSeqRef.current = msg.seq;
        saveLastSeq(matchId, msg.seq);
        setLastSeq(msg.seq);
        setLatestBallSeq(msg.seq);

        setBalls((prev) => {
          const next = [...prev, msg];
          // Keep sorted defensively in case of unexpected ordering.
          next.sort((a, b) => a.seq - b.seq);
          const trimmed = next.slice(-MAX_KEPT_BALLS);
          saveCachedBalls(matchId, trimmed);
          return trimmed;
        });

        callbacksRef.current.onBallReceived?.(msg);
      };

      ws.onerror = () => {
        if (disposed) return;
        setSocketError('Live connection interrupted.');
      };

      ws.onclose = (event) => {
        if (disposed) return;
        socketRef.current = null;

        // Fatal client parameter / missing match error — stay offline until user retries.
        if (event.code === 4400 || event.code === 4404) {
          setConnectionState('offline');
          return;
        }

        scheduleReconnect();
      };
    };

    connect();

    return () => {
      disposed = true;
      clearTimer();
      const ws = socketRef.current;
      socketRef.current = null;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
    };
  }, [matchId, connectNonce]);

  return {
    balls,
    lastSeq,
    latestBallSeq,
    connectionState,
    socketError,
    reconnectAttempt,
    reconnectNow,
  };
}
