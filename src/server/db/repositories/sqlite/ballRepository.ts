import type { ExtraType } from '../../../../shared/types.js';
import type { SqliteDatabase } from '../../index.js';
import type { BallRecord, BallRepository, CreateBallInput } from '../types.js';

interface BallRow {
  id: string;
  match_id: string;
  seq: number;
  innings: number;
  over_number: number;
  ball_in_over: number;
  legal_ball: number;
  runs: number;
  extra_runs: number;
  extra_type: ExtraType;
  wicket: number;
  batter: string;
  bowler: string;
  commentary: string;
  score_runs: number;
  score_wickets: number;
  score_legal_balls: number;
  created_at: string;
}

const BALL_COLUMNS = `
  id, match_id, seq, innings, over_number, ball_in_over, legal_ball,
  runs, extra_runs, extra_type, wicket, batter, bowler, commentary,
  score_runs, score_wickets, score_legal_balls, created_at
`;

function mapBall(row: BallRow): BallRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    seq: row.seq,
    innings: row.innings,
    overNumber: row.over_number,
    ballInOver: row.ball_in_over,
    legalBall: row.legal_ball === 1,
    runs: row.runs,
    extraRuns: row.extra_runs,
    extraType: row.extra_type,
    wicket: row.wicket === 1,
    batter: row.batter,
    bowler: row.bowler,
    commentary: row.commentary,
    scoreRuns: row.score_runs,
    scoreWickets: row.score_wickets,
    scoreLegalBalls: row.score_legal_balls,
    createdAt: row.created_at,
  };
}

export class SqliteBallRepository implements BallRepository {
  constructor(private readonly db: SqliteDatabase) {}

  insert(input: CreateBallInput): BallRecord {
    this.db
      .prepare(
        `INSERT INTO balls (
          id, match_id, seq, innings, over_number, ball_in_over, legal_ball,
          runs, extra_runs, extra_type, wicket, batter, bowler, commentary,
          score_runs, score_wickets, score_legal_balls, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.matchId,
        input.seq,
        input.innings,
        input.overNumber,
        input.ballInOver,
        input.legalBall ? 1 : 0,
        input.runs,
        input.extraRuns,
        input.extraType,
        input.wicket ? 1 : 0,
        input.batter,
        input.bowler,
        input.commentary,
        input.scoreRuns,
        input.scoreWickets,
        input.scoreLegalBalls,
        input.createdAt
      );

    return { ...input };
  }

  updateCommentary(matchId: string, seq: number, commentary: string): boolean {
    const info = this.db
      .prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?')
      .run(commentary, matchId, seq);
    return info.changes === 1;
  }

  findSince(matchId: string, sinceSeq: number): BallRecord[] {
    const rows = this.db
      .prepare(
        `SELECT ${BALL_COLUMNS}
         FROM balls
         WHERE match_id = ? AND seq > ?
         ORDER BY seq ASC`
      )
      .all(matchId, sinceSeq) as BallRow[];
    return rows.map(mapBall);
  }

  findByInnings(matchId: string, innings: number): BallRecord[] {
    const rows = this.db
      .prepare(
        `SELECT ${BALL_COLUMNS}
         FROM balls
         WHERE match_id = ? AND innings = ?
         ORDER BY seq ASC`
      )
      .all(matchId, innings) as BallRow[];
    return rows.map(mapBall);
  }

  findByOver(matchId: string, innings: number, overNumber: number): BallRecord[] {
    const rows = this.db
      .prepare(
        `SELECT ${BALL_COLUMNS}
         FROM balls
         WHERE match_id = ? AND innings = ? AND over_number = ?
         ORDER BY seq ASC`
      )
      .all(matchId, innings, overNumber) as BallRow[];
    return rows.map(mapBall);
  }

  findLatest(matchId: string): BallRecord | null {
    const row = this.db
      .prepare(
        `SELECT ${BALL_COLUMNS}
         FROM balls
         WHERE match_id = ?
         ORDER BY seq DESC
         LIMIT 1`
      )
      .get(matchId) as BallRow | undefined;
    return row ? mapBall(row) : null;
  }

  getMaxSeq(matchId: string): number {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?')
      .get(matchId) as { max_seq: number };
    return row.max_seq;
  }
}
