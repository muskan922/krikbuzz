import type { BallsResponse, HealthResponse, MatchesResponse } from '../shared/types.js';

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // Keep default status message.
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return fetchJson<HealthResponse>('/api/health', signal);
}

export function getMatches(signal?: AbortSignal): Promise<MatchesResponse> {
  return fetchJson<MatchesResponse>('/api/matches', signal);
}

export function getMatchBalls(matchId: string, since = 0, signal?: AbortSignal): Promise<BallsResponse> {
  const params = new URLSearchParams({ since: String(since) });
  return fetchJson<BallsResponse>(`/api/matches/${encodeURIComponent(matchId)}/balls?${params.toString()}`, signal);
}
