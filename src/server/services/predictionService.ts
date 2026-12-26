import crypto from 'node:crypto';
import type {
  LeaderboardEntry,
  LeaderboardEvent,
  PredictionBucket,
  PredictionDto,
  PredictionTarget,
} from '../../shared/types.js';
import type { PredictionRecord, Repositories } from '../db/repositories/types.js';
import { ApiError } from '../middleware/errorHandler.js';

const BUCKET_INDEX: Record<PredictionBucket, number> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePredictionBucket(predicted: PredictionBucket, actualRuns: number): number {
  const actualBucket = getBucketForRuns(actualRuns);
  const distance = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]);
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

export function toPredictionDto(record: PredictionRecord): PredictionDto {
  return {
    id: record.id,
    matchId: record.matchId,
    userId: record.userId,
    innings: record.innings,
    over: record.overNumber,
    bucket: record.bucket,
    status: record.status,
    points: record.points,
    actualRuns: record.actualRuns,
    createdAt: record.createdAt,
    scoredAt: record.scoredAt,
  };
}

export interface ScoreOverResult {
  innings: number;
  over: number;
  actualRuns: number;
  scoredCount: number;
  leaderboard: LeaderboardEntry[];
  event: LeaderboardEvent | null;
}

export class PredictionService {
  constructor(
    private readonly repos: Repositories,
    private readonly options: {
      oversPerInnings: number;
    }
  ) {}

  /**
   * Computes the next over currently open for prediction strictly from
   * persisted match and ball state.
   */
  getNextTarget(matchId: string): PredictionTarget {
    const match = this.repos.matches.findById(matchId);
    if (!match) {
      throw new ApiError(404, `Match "${matchId}" was not found.`);
    }

    const latest = this.repos.balls.findLatest(matchId);
    if (!latest) {
      return { innings: match.currentInnings, over: 0, locked: false };
    }

    const maxLegalBalls = this.options.oversPerInnings * 6;
    if (latest.scoreWickets >= 10 || latest.scoreLegalBalls >= maxLegalBalls) {
      const nextInnings = latest.innings + 1;
      const nextOverBalls = this.repos.balls.findByOver(matchId, nextInnings, 0);
      return {
        innings: nextInnings,
        over: 0,
        locked: nextOverBalls.length > 0,
      };
    }

    const currentOver = Math.floor(latest.scoreLegalBalls / 6);
    const currentOverBalls = this.repos.balls.findByOver(matchId, latest.innings, currentOver);

    // Zero balls bowled in currentOver means it has not started yet and is open for prediction.
    if (currentOverBalls.length === 0) {
      return { innings: latest.innings, over: currentOver, locked: false };
    }

    // Current over has started -> predictions for it are locked; advance to the next over.
    const nextOver = currentOver + 1;
    if (nextOver >= this.options.oversPerInnings) {
      return { innings: latest.innings + 1, over: 0, locked: false };
    }

    return { innings: latest.innings, over: nextOver, locked: false };
  }

  submitPrediction(input: {
    matchId: string;
    userId: string;
    innings: number;
    over: number;
    bucket: PredictionBucket;
  }): PredictionDto {
    const match = this.repos.matches.findById(input.matchId);
    if (!match) {
      throw new ApiError(404, `Match "${input.matchId}" was not found.`);
    }

    return this.repos.runInTransaction(() => {
      const nextTarget = this.getNextTarget(input.matchId);

      // Explicitly check if the requested over already started or is in the past.
      const existingBallsForTarget = this.repos.balls.findByOver(
        input.matchId,
        input.innings,
        input.over
      );
      const isPastTarget =
        input.innings < nextTarget.innings ||
        (input.innings === nextTarget.innings && input.over < nextTarget.over);

      if (existingBallsForTarget.length > 0 || isPastTarget) {
        throw new ApiError(
          409,
          `Predictions for innings ${input.innings}, over ${input.over + 1} are locked because that over has already started.`
        );
      }

      if (input.innings !== nextTarget.innings || input.over !== nextTarget.over) {
        throw new ApiError(
          400,
          `Only the next upcoming over (innings ${nextTarget.innings}, over ${nextTarget.over + 1}) is open for predictions.`
        );
      }

      const duplicate = this.repos.predictions.findByUserAndOver(
        input.matchId,
        input.userId,
        input.innings,
        input.over
      );
      if (duplicate) {
        throw new ApiError(
          409,
          `You already submitted a prediction for innings ${input.innings}, over ${input.over + 1}.`
        );
      }

      try {
        const created = this.repos.predictions.create({
          id: crypto.randomUUID(),
          matchId: input.matchId,
          userId: input.userId,
          innings: input.innings,
          overNumber: input.over,
          bucket: input.bucket,
          createdAt: new Date().toISOString(),
        });
        return toPredictionDto(created);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          throw new ApiError(
            409,
            `You already submitted a prediction for innings ${input.innings}, over ${input.over + 1}.`
          );
        }
        throw err;
      }
    });
  }

  /**
   * Idempotently scores all pending predictions for a completed over.
   * Safe to call repeatedly or after server restart — already-scored rows are untouched.
   */
  scoreOver(matchId: string, innings: number, over: number): ScoreOverResult {
    return this.repos.runInTransaction(() => {
      const overBalls = this.repos.balls.findByOver(matchId, innings, over);
      const actualRuns = overBalls.reduce((sum, ball) => sum + ball.runs + ball.extraRuns, 0);
      const pending = this.repos.predictions.findPendingByOver(matchId, innings, over);
      const scoredAt = new Date().toISOString();

      let scoredCount = 0;
      for (const prediction of pending) {
        const points = scorePredictionBucket(prediction.bucket, actualRuns);
        const updated = this.repos.predictions.markScored(prediction.id, points, actualRuns, scoredAt);
        if (updated) scoredCount += 1;
      }

      const leaderboard = this.repos.predictions.getLeaderboard(matchId);
      const event: LeaderboardEvent | null =
        scoredCount > 0
          ? {
              type: 'leaderboard',
              matchId,
              innings,
              over,
              actualRuns,
              leaderboard,
            }
          : null;

      return { innings, over, actualRuns, scoredCount, leaderboard, event };
    });
  }

  getLeaderboard(matchId: string): LeaderboardEntry[] {
    const match = this.repos.matches.findById(matchId);
    if (!match) {
      throw new ApiError(404, `Match "${matchId}" was not found.`);
    }
    return this.repos.predictions.getLeaderboard(matchId);
  }

  getUserPredictions(matchId: string, userId: string): {
    nextTarget: PredictionTarget;
    predictions: PredictionDto[];
  } {
    const nextTarget = this.getNextTarget(matchId);
    const records = this.repos.predictions.findByUserForMatch(matchId, userId);
    return {
      nextTarget,
      predictions: records.map(toPredictionDto),
    };
  }
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}
