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

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];
export type PredictionStatus = 'pending' | 'scored';

export interface PredictionDto {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  points: number | null;
  actualRuns: number | null;
  createdAt: string;
  scoredAt: string | null;
}

export interface PredictionTarget {
  innings: number;
  over: number;
  locked: boolean;
}

export interface PredictionsMeResponse {
  nextTarget: PredictionTarget;
  predictions: PredictionDto[];
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalScoredPredictions: number;
}

export interface LeaderboardResponse {
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export interface LeaderboardEvent {
  type: 'leaderboard';
  matchId: string;
  innings: number;
  over: number;
  actualRuns: number;
  leaderboard: LeaderboardEntry[];
}

export interface ChatMessageDto {
  id: string;
  matchId: string;
  user: {
    id: string;
    name: string;
  };
  text: string;
  createdAt: string;
}

export interface ChatEvent extends ChatMessageDto {
  type: 'chat';
}

export interface ChatHistoryResponse {
  messages: ChatMessageDto[];
}

export interface CommentaryEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string;
}

export interface InningsSummaryDto {
  matchId: string;
  innings: number;
  highlights: [string, string, string];
  createdAt: string;
}

export interface InningsSummaryEvent {
  type: 'innings_summary';
  matchId: string;
  innings: number;
  highlights: [string, string, string];
}

export interface InningsSummariesResponse {
  matchId: string;
  summaries: InningsSummaryDto[];
}

export interface AskResponse {
  answer: string;
}

export interface WsErrorMessage {
  type: 'error';
  code?: number;
  error: string;
}

export type WsServerMessage =
  | BallEvent
  | CommentaryEvent
  | InningsSummaryEvent
  | LeaderboardEvent
  | ChatEvent
  | WsErrorMessage;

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
  reason?: string;
  details?: unknown;
}
