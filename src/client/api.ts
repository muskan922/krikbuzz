import type {
  AuthResponse,
  BallEvent,
  BallsResponse,
  ChatEvent,
  ChatHistoryResponse,
  HealthResponse,
  LeaderboardResponse,
  MatchesResponse,
  PredictionBucket,
  PredictionDto,
  PredictionsMeResponse,
} from '../shared/types.js';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly reason?: string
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
    let reason: string | undefined;
    try {
      const payload = (await response.json()) as {
        error?: string;
        reason?: string;
        details?: Array<{ path?: string; message?: string }>;
      };
      if (Array.isArray(payload?.details) && payload.details.length > 0) {
        message = payload.details
          .map((d) => (d.path ? `${d.path}: ${d.message ?? 'Invalid value'}` : d.message ?? 'Invalid value'))
          .join(' · ');
      } else if (payload?.error) {
        message = payload.error;
      }
      if (payload?.reason) reason = payload.reason;
    } catch {
      // Keep default status message.
    }
    throw new HttpError(response.status, message, reason);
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

export function getMyPredictions(
  matchId: string,
  token: string,
  signal?: AbortSignal
): Promise<PredictionsMeResponse> {
  return fetchJson<PredictionsMeResponse>(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
}

export function submitPrediction(
  matchId: string,
  token: string,
  payload: { innings: number; over: number; bucket: PredictionBucket }
): Promise<PredictionDto> {
  return fetchJson<PredictionDto>(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
}

export function getLeaderboard(matchId: string, signal?: AbortSignal): Promise<LeaderboardResponse> {
  return fetchJson<LeaderboardResponse>(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, {
    signal,
  });
}

export function getChatHistory(
  matchId: string,
  limit = 50,
  signal?: AbortSignal
): Promise<ChatHistoryResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  return fetchJson<ChatHistoryResponse>(`/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`, {
    signal,
  });
}

export function sendChatMessage(matchId: string, token: string, text: string): Promise<ChatEvent> {
  return fetchJson<ChatEvent>(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ text }),
  });
}

export function askMatch(matchId: string, question: string): Promise<import('../shared/types.js').AskResponse> {
  return fetchJson<import('../shared/types.js').AskResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: 'POST',
      body: JSON.stringify({ question }),
    }
  );
}

export function getInningsSummaries(
  matchId: string,
  signal?: AbortSignal
): Promise<import('../shared/types.js').InningsSummariesResponse> {
  return fetchJson<import('../shared/types.js').InningsSummariesResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/summaries`,
    { signal }
  );
}
