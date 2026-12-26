import type {
  ExtraType,
  LeaderboardEntry,
  MatchStatus,
  PredictionBucket,
  PredictionStatus,
  UserRole,
} from '../../../shared/types.js';

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  createdAt: string;
}

export interface CreateUserInput {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  createdAt: string;
}

export interface MatchRecord {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  currentInnings: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertMatchInput {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  currentInnings: number;
  createdAt: string;
  updatedAt: string;
}

export interface BallRecord {
  id: string;
  matchId: string;
  seq: number;
  innings: number;
  overNumber: number;
  ballInOver: number;
  legalBall: boolean;
  runs: number;
  extraRuns: number;
  extraType: ExtraType;
  wicket: boolean;
  batter: string;
  bowler: string;
  commentary: string;
  scoreRuns: number;
  scoreWickets: number;
  scoreLegalBalls: number;
  createdAt: string;
}

export interface CreateBallInput {
  id: string;
  matchId: string;
  seq: number;
  innings: number;
  overNumber: number;
  ballInOver: number;
  legalBall: boolean;
  runs: number;
  extraRuns: number;
  extraType: ExtraType;
  wicket: boolean;
  batter: string;
  bowler: string;
  commentary: string;
  scoreRuns: number;
  scoreWickets: number;
  scoreLegalBalls: number;
  createdAt: string;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  overNumber: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  points: number | null;
  actualRuns: number | null;
  createdAt: string;
  scoredAt: string | null;
}

export interface CreatePredictionInput {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  overNumber: number;
  bucket: PredictionBucket;
  createdAt: string;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface CreateChatMessageInput {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface UserRepository {
  findByEmail(email: string): UserRecord | null;
  findById(id: string): UserRecord | null;
  create(input: CreateUserInput): UserRecord;
  upsertAdminByEmail(input: CreateUserInput): UserRecord;
}

export interface MatchRepository {
  findById(id: string): MatchRecord | null;
  listAll(): MatchRecord[];
  ensureExists(input: UpsertMatchInput): MatchRecord;
  updateCurrentInnings(id: string, currentInnings: number, updatedAt: string): void;
  updateStatus(id: string, status: MatchStatus, updatedAt: string): void;
}

export interface InningsSummaryRecord {
  matchId: string;
  innings: number;
  highlights: [string, string, string];
  createdAt: string;
}

export interface InningsSummaryRepository {
  upsert(record: InningsSummaryRecord): InningsSummaryRecord;
  findByMatch(matchId: string): InningsSummaryRecord[];
  findByMatchAndInnings(matchId: string, innings: number): InningsSummaryRecord | null;
}

export interface BallRepository {
  insert(input: CreateBallInput): BallRecord;
  updateCommentary(matchId: string, seq: number, commentary: string): boolean;
  findSince(matchId: string, sinceSeq: number): BallRecord[];
  findByInnings(matchId: string, innings: number): BallRecord[];
  findByOver(matchId: string, innings: number, overNumber: number): BallRecord[];
  findLatest(matchId: string): BallRecord | null;
  getMaxSeq(matchId: string): number;
}

export interface PredictionRepository {
  create(input: CreatePredictionInput): PredictionRecord;
  findByUserAndOver(matchId: string, userId: string, innings: number, overNumber: number): PredictionRecord | null;
  findByUserForMatch(matchId: string, userId: string): PredictionRecord[];
  findPendingByOver(matchId: string, innings: number, overNumber: number): PredictionRecord[];
  markScored(id: string, points: number, actualRuns: number, scoredAt: string): boolean;
  getLeaderboard(matchId: string): LeaderboardEntry[];
}

export interface ChatRepository {
  create(input: CreateChatMessageInput): ChatMessageRecord;
  findRecent(matchId: string, limit: number): ChatMessageRecord[];
}

/**
 * Storage-agnostic repository bundle. Swap SQLite implementations for
 * PostgreSQL implementations behind this interface without touching routes/services.
 */
export interface Repositories {
  users: UserRepository;
  matches: MatchRepository;
  balls: BallRepository;
  predictions: PredictionRepository;
  chat: ChatRepository;
  summaries: InningsSummaryRepository;
  runInTransaction<T>(fn: () => T): T;
}
