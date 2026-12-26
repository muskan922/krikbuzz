import type {
  AuthResponse,
  BallEvent,
  BallsResponse,
  HealthResponse,
  MatchesResponse,
} from '../shared/types.js';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // Keep default status message.
    }
    throw new HttpError(response.status, message);
  }

  return (await response.json()) as T;
}

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return fetchJson<HealthResponse>('/api/health', { signal });
}

export function getMatches(signal?: AbortSignal): Promise<MatchesResponse> {
  return fetchJson<MatchesResponse>('/api/matches', { signal });
}

export function getMatchBalls(matchId: string, since = 0, signal?: AbortSignal): Promise<BallsResponse> {
  const params = new URLSearchParams({ since: String(since) });
  return fetchJson<BallsResponse>(`/api/matches/${encodeURIComponent(matchId)}/balls?${params.toString()}`, {
    signal,
  });
}

export function signup(payload: { name: string; email: string; password: string }): Promise<AuthResponse> {
  return fetchJson<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function login(payload: { email: string; password: string }): Promise<AuthResponse> {
  return fetchJson<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function simulateNextBall(matchId: string, token: string): Promise<BallEvent> {
  return fetchJson<BallEvent>(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}
