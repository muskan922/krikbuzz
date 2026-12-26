import type { ExtraType, MatchStatus, UserRole } from '../../../shared/types.js';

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

export interface BallRepository {
  insert(input: CreateBallInput): BallRecord;
  findSince(matchId: string, sinceSeq: number): BallRecord[];
  findByInnings(matchId: string, innings: number): BallRecord[];
  findLatest(matchId: string): BallRecord | null;
  getMaxSeq(matchId: string): number;
}

/**
 * Storage-agnostic repository bundle. Swap SQLite implementations for
 * PostgreSQL implementations behind this interface without touching routes/services.
 */
export interface Repositories {
  users: UserRepository;
  matches: MatchRepository;
  balls: BallRepository;
  runInTransaction<T>(fn: () => T): T;
}
