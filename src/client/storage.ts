import type { AuthResponse, BallEvent } from '../shared/types.js';

const AUTH_STORAGE_KEY = 'krikbuzz.auth';
const MAX_CACHED_BALLS = 80;

function lastSeqKey(matchId: string): string {
  return `krikbuzz.match.${matchId}.lastSeq`;
}

function cachedBallsKey(matchId: string): string {
  return `krikbuzz.match.${matchId}.balls`;
}

export function loadStoredAuth(): AuthResponse | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthResponse>;
    if (
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      parsed.user &&
      typeof parsed.user.id === 'string' &&
      typeof parsed.user.email === 'string' &&
      typeof parsed.user.name === 'string' &&
      (parsed.user.role === 'fan' || parsed.user.role === 'admin')
    ) {
      return { token: parsed.token, user: parsed.user };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredAuth(auth: AuthResponse): void {
  try {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
  } catch {
    // Ignore storage quota/privacy errors.
  }
}

export function clearStoredAuth(): void {
  try {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function loadLastSeq(matchId: string): number {
  try {
    const raw = window.localStorage.getItem(lastSeqKey(matchId));
    if (!raw) return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function saveLastSeq(matchId: string, seq: number): void {
  try {
    window.localStorage.setItem(lastSeqKey(matchId), String(Math.max(0, Math.trunc(seq))));
  } catch {
    // Ignore storage errors.
  }
}

export function loadCachedBalls(matchId: string): BallEvent[] {
  try {
    const raw = window.localStorage.getItem(cachedBallsKey(matchId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BallEvent[]) : [];
  } catch {
    return [];
  }
}

export function saveCachedBalls(matchId: string, balls: BallEvent[]): void {
  try {
    const trimmed = balls.slice(-MAX_CACHED_BALLS);
    window.localStorage.setItem(cachedBallsKey(matchId), JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota/privacy errors.
  }
}

export function clearMatchCache(matchId: string): void {
  try {
    window.localStorage.removeItem(lastSeqKey(matchId));
    window.localStorage.removeItem(cachedBallsKey(matchId));
  } catch {
    // Ignore storage errors.
  }
}

const NOTIFY_WICKET_KEY = 'krikbuzz.notify.wickets';

function cachedMatchKey(matchId: string): string {
  return `krikbuzz.match.${matchId}.summary`;
}

export function loadWicketNotifyPref(): boolean {
  try {
    return window.localStorage.getItem(NOTIFY_WICKET_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveWicketNotifyPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(NOTIFY_WICKET_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors.
  }
}

export function saveCachedMatchSummary(matchId: string, summary: unknown): void {
  try {
    window.localStorage.setItem(cachedMatchKey(matchId), JSON.stringify(summary));
  } catch {
    // Ignore storage errors.
  }
}

export function loadCachedMatchSummary<T>(matchId: string): T | null {
  try {
    const raw = window.localStorage.getItem(cachedMatchKey(matchId));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
