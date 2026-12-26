import type { BallEvent } from '../../shared/types.js';

export type BallBroadcastListener = (payload: string, ball: BallEvent) => void;

/**
 * Storage/transport-agnostic pub/sub hub for live match deliveries.
 * Swap InMemoryLiveEventHub for a Redis pub/sub implementation later
 * without changing BallSimulator or LiveWebSocketServer.
 */
export interface LiveEventHub {
  publishBall(ball: BallEvent): void;
  subscribe(matchId: string, listener: BallBroadcastListener): () => void;
  subscriberCount(matchId?: string): number;
  close(): void;
}

/**
 * Single-node in-memory event hub.
 * Serializes each BallEvent to JSON once per broadcast and fans out the
 * exact payload string to every listener subscribed to that matchId.
 */
export class InMemoryLiveEventHub implements LiveEventHub {
  private readonly channels = new Map<string, Set<BallBroadcastListener>>();

  publishBall(ball: BallEvent): void {
    const listeners = this.channels.get(ball.matchId);
    if (!listeners || listeners.size === 0) return;

    const payload = JSON.stringify(ball);
    for (const listener of listeners) {
      try {
        listener(payload, ball);
      } catch (err) {
        console.error('[ws-hub] Listener failed during broadcast:', err);
      }
    }
  }

  subscribe(matchId: string, listener: BallBroadcastListener): () => void {
    let listeners = this.channels.get(matchId);
    if (!listeners) {
      listeners = new Set();
      this.channels.set(matchId, listeners);
    }
    listeners.add(listener);

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const current = this.channels.get(matchId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.channels.delete(matchId);
      }
    };
  }

  subscriberCount(matchId?: string): number {
    if (matchId !== undefined) {
      return this.channels.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const listeners of this.channels.values()) {
      total += listeners.size;
    }
    return total;
  }

  close(): void {
    this.channels.clear();
  }
}
