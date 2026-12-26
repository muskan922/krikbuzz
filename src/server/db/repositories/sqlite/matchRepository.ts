import type { MatchStatus } from '../../../../shared/types.js';
import type { SqliteDatabase } from '../../index.js';
import type { MatchRecord, MatchRepository, UpsertMatchInput } from '../types.js';

interface MatchRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  status: MatchStatus;
  current_innings: number;
  created_at: string;
  updated_at: string;
}

function mapMatch(row: MatchRow): MatchRecord {
  return {
    id: row.id,
    title: row.title,
    teamA: row.team_a,
    teamB: row.team_b,
    status: row.status,
    currentInnings: row.current_innings,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteMatchRepository implements MatchRepository {
  constructor(private readonly db: SqliteDatabase) {}

  findById(id: string): MatchRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, title, team_a, team_b, status, current_innings, created_at, updated_at
         FROM matches WHERE id = ?`
      )
      .get(id) as MatchRow | undefined;
    return row ? mapMatch(row) : null;
  }

  listAll(): MatchRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, title, team_a, team_b, status, current_innings, created_at, updated_at
         FROM matches
         ORDER BY CASE WHEN id = 'demo' THEN 0 ELSE 1 END, created_at DESC`
      )
      .all() as MatchRow[];
    return rows.map(mapMatch);
  }

  ensureExists(input: UpsertMatchInput): MatchRecord {
    const existing = this.findById(input.id);
    if (existing) {
      if (existing.status !== input.status) {
        this.updateStatus(existing.id, input.status, input.updatedAt);
        return { ...existing, status: input.status, updatedAt: input.updatedAt };
      }
      return existing;
    }

    this.db
      .prepare(
        `INSERT INTO matches (id, title, team_a, team_b, status, current_innings, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.title,
        input.teamA,
        input.teamB,
        input.status,
        input.currentInnings,
        input.createdAt,
        input.updatedAt
      );

    return { ...input };
  }

  updateCurrentInnings(id: string, currentInnings: number, updatedAt: string): void {
    this.db
      .prepare('UPDATE matches SET current_innings = ?, updated_at = ? WHERE id = ?')
      .run(currentInnings, updatedAt, id);
  }

  updateStatus(id: string, status: MatchStatus, updatedAt: string): void {
    this.db
      .prepare('UPDATE matches SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, updatedAt, id);
  }
}
