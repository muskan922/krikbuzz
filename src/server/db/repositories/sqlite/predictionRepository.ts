import type { LeaderboardEntry, PredictionBucket, PredictionStatus } from '../../../../shared/types.js';
import type { SqliteDatabase } from '../../index.js';
import type { CreatePredictionInput, PredictionRecord, PredictionRepository } from '../types.js';

interface PredictionRow {
  id: string;
  match_id: string;
  user_id: string;
  innings: number;
  over_number: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  points: number | null;
  actual_runs: number | null;
  created_at: string;
  scored_at: string | null;
}

interface LeaderboardRow {
  user_id: string;
  name: string;
  total_points: number;
  correct_predictions: number;
  total_scored_predictions: number;
}

const PREDICTION_COLUMNS = `
  id, match_id, user_id, innings, over_number, bucket, status, points, actual_runs, created_at, scored_at
`;

function mapPrediction(row: PredictionRow): PredictionRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    innings: row.innings,
    overNumber: row.over_number,
    bucket: row.bucket,
    status: row.status,
    points: row.points,
    actualRuns: row.actual_runs,
    createdAt: row.created_at,
    scoredAt: row.scored_at,
  };
}

export class SqlitePredictionRepository implements PredictionRepository {
  constructor(private readonly db: SqliteDatabase) {}

  create(input: CreatePredictionInput): PredictionRecord {
    this.db
      .prepare(
        `INSERT INTO predictions (id, match_id, user_id, innings, over_number, bucket, status, points, actual_runs, created_at, scored_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, NULL)`
      )
      .run(
        input.id,
        input.matchId,
        input.userId,
        input.innings,
        input.overNumber,
        input.bucket,
        input.createdAt
      );

    return {
      ...input,
      status: 'pending',
      points: null,
      actualRuns: null,
      scoredAt: null,
    };
  }

  findByUserAndOver(
    matchId: string,
    userId: string,
    innings: number,
    overNumber: number
  ): PredictionRecord | null {
    const row = this.db
      .prepare(
        `SELECT ${PREDICTION_COLUMNS}
         FROM predictions
         WHERE match_id = ? AND user_id = ? AND innings = ? AND over_number = ?`
      )
      .get(matchId, userId, innings, overNumber) as PredictionRow | undefined;
    return row ? mapPrediction(row) : null;
  }

  findByUserForMatch(matchId: string, userId: string): PredictionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT ${PREDICTION_COLUMNS}
         FROM predictions
         WHERE match_id = ? AND user_id = ?
         ORDER BY innings DESC, over_number DESC
         LIMIT 30`
      )
      .all(matchId, userId) as PredictionRow[];
    return rows.map(mapPrediction);
  }

  findPendingByOver(matchId: string, innings: number, overNumber: number): PredictionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT ${PREDICTION_COLUMNS}
         FROM predictions
         WHERE match_id = ? AND innings = ? AND over_number = ? AND status = 'pending'`
      )
      .all(matchId, innings, overNumber) as PredictionRow[];
    return rows.map(mapPrediction);
  }

  markScored(id: string, points: number, actualRuns: number, scoredAt: string): boolean {
    const info = this.db
      .prepare(
        `UPDATE predictions
         SET status = 'scored', points = ?, actual_runs = ?, scored_at = ?
         WHERE id = ? AND status = 'pending'`
      )
      .run(points, actualRuns, scoredAt, id);
    return info.changes === 1;
  }

  getLeaderboard(matchId: string): LeaderboardEntry[] {
    const rows = this.db
      .prepare(
        `SELECT
           u.id AS user_id,
           u.name AS name,
           COALESCE(SUM(p.points), 0) AS total_points,
           SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS correct_predictions,
           COUNT(p.id) AS total_scored_predictions
         FROM predictions p
         INNER JOIN users u ON u.id = p.user_id
         WHERE p.match_id = ? AND p.status = 'scored'
         GROUP BY u.id, u.name
         ORDER BY total_points DESC, correct_predictions DESC, u.name COLLATE NOCASE ASC`
      )
      .all(matchId) as LeaderboardRow[];

    return rows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      totalPoints: Number(row.total_points),
      correctPredictions: Number(row.correct_predictions),
      totalScoredPredictions: Number(row.total_scored_predictions),
    }));
  }
}
