export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

/**
 * Per-key sliding-window rate limiter (default: 5 events per 10 seconds per user).
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(options?: {
    maxRequests?: number;
    windowMs?: number;
    now?: () => number;
  }) {
    this.maxRequests = options?.maxRequests ?? 5;
    this.windowMs = options?.windowMs ?? 10_000;
    this.now = options?.now ?? (() => Date.now());
  }

  consume(key: string): RateLimitResult {
    const currentTime = this.now();
    const cutoff = currentTime - this.windowMs;
    const existing = this.hits.get(key);
    const active = existing ? existing.filter((timestamp) => timestamp > cutoff) : [];

    if (active.length >= this.maxRequests) {
      const oldest = active[0];
      const retryAfterMs = Math.max(1, oldest + this.windowMs - currentTime);
      this.hits.set(key, active);
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    active.push(currentTime);
    this.hits.set(key, active);

    // Light opportunistic cleanup so memory stays bounded.
    if (this.hits.size > 1000) {
      for (const [k, timestamps] of this.hits) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
          this.hits.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterMs: 0,
    };
  }
}
