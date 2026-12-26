export type UserRole = 'fan' | 'admin';

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: SafeUser;
}

export type MatchStatus = 'scheduled' | 'live' | 'completed';

export type ExtraType = 'wide' | 'no_ball' | null;

export interface ScoreSummary {
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
}

export interface BallEvent {
  type: 'ball';
  seq: number;
  matchId: string;
  innings: number;
  over: number;
  ballInOver: number;
  legalBall: boolean;
  runs: number;
  extraRuns: number;
  extraType: ExtraType;
  wicket: boolean;
  batter: string;
  bowler: string;
  commentary: string;
  score: ScoreSummary;
  createdAt: string;
}

export interface ActiveBatters {
  striker: string;
  nonStriker: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  currentInnings: number;
  battingTeam: string;
  bowlingTeam: string;
  lastSeq: number;
  score: ScoreSummary;
  currentBatters?: ActiveBatters;
  currentBowler?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WsErrorMessage {
  type: 'error';
  code?: number;
  error: string;
}

export type WsServerMessage = BallEvent | WsErrorMessage;

export interface HealthResponse {
  status: 'ok';
}

export interface MatchesResponse {
  matches: MatchSummary[];
}

export interface BallsResponse {
  balls: BallEvent[];
}

export interface ApiErrorBody {
  error: string;
  details?: unknown;
}
