import type { SqliteDatabase } from '../../index.js';
import type { InningsSummaryRecord, InningsSummaryRepository } from '../types.js';

interface SummaryRow {
  match_id: string;
  innings: number;
  highlights_json: string;
  created_at: string;
}

function mapSummary(row: SummaryRow): InningsSummaryRecord {
  const parsed = JSON.parse(row.highlights_json) as [string, string, string];
  return {
    matchId: row.match_id,
    innings: row.innings,
    highlights: [parsed[0], parsed[1], parsed[2]],
    createdAt: row.created_at,
  };
}

export class SqliteInningsSummaryRepository implements InningsSummaryRepository {
  constructor(private readonly db: SqliteDatabase) {}

  upsert(record: InningsSummaryRecord): InningsSummaryRecord {
    this.db
      .prepare(
        `INSERT INTO innings_summaries (match_id, innings, highlights_json, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(match_id, innings) DO UPDATE SET
           highlights_json = excluded.highlights_json,
           created_at = excluded.created_at`
      )
      .run(record.matchId, record.innings, JSON.stringify(record.highlights), record.createdAt);

    return record;
  }

  findByMatch(matchId: string): InningsSummaryRecord[] {
    const rows = this.db
      .prepare(
        `SELECT match_id, innings, highlights_json, created_at
         FROM innings_summaries
         WHERE match_id = ?
         ORDER BY innings DESC`
      )
      .all(matchId) as SummaryRow[];
    return rows.map(mapSummary);
  }

  findByMatchAndInnings(matchId: string, innings: number): InningsSummaryRecord | null {
    const row = this.db
      .prepare(
        `SELECT match_id, innings, highlights_json, created_at
         FROM innings_summaries
         WHERE match_id = ? AND innings = ?`
      )
      .get(matchId, innings) as SummaryRow | undefined;
    return row ? mapSummary(row) : null;
  }
}
