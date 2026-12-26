import type { SqliteDatabase } from './index.js';

interface Migration {
  version: number;
  name: string;
  up(db: SqliteDatabase): void;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('fan', 'admin')),
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS matches (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          team_a TEXT NOT NULL,
          team_b TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('scheduled', 'live', 'completed')),
          current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings >= 1),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS balls (
          id TEXT PRIMARY KEY,
          match_id TEXT NOT NULL,
          seq INTEGER NOT NULL CHECK (seq >= 1),
          innings INTEGER NOT NULL CHECK (innings >= 1),
          over_number INTEGER NOT NULL CHECK (over_number >= 0),
          ball_in_over INTEGER NOT NULL CHECK (ball_in_over >= 1),
          legal_ball INTEGER NOT NULL CHECK (legal_ball IN (0, 1)),
          runs INTEGER NOT NULL CHECK (runs >= 0),
          extra_runs INTEGER NOT NULL DEFAULT 0 CHECK (extra_runs >= 0),
          extra_type TEXT CHECK (extra_type IS NULL OR extra_type IN ('wide', 'no_ball')),
          wicket INTEGER NOT NULL DEFAULT 0 CHECK (wicket IN (0, 1)),
          batter TEXT NOT NULL,
          bowler TEXT NOT NULL,
          commentary TEXT NOT NULL,
          score_runs INTEGER NOT NULL CHECK (score_runs >= 0),
          score_wickets INTEGER NOT NULL CHECK (score_wickets >= 0),
          score_legal_balls INTEGER NOT NULL CHECK (score_legal_balls >= 0),
          created_at TEXT NOT NULL,
          FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_balls_match_seq
          ON balls (match_id, seq);

        CREATE INDEX IF NOT EXISTS idx_balls_match_innings_over
          ON balls (match_id, innings, over_number);
      `);
    },
  },
  {
    version: 2,
    name: 'predictions_and_chat',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS predictions (
          id TEXT PRIMARY KEY,
          match_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          innings INTEGER NOT NULL CHECK (innings >= 1),
          over_number INTEGER NOT NULL CHECK (over_number >= 0),
          bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scored')),
          points INTEGER,
          actual_runs INTEGER,
          created_at TEXT NOT NULL,
          scored_at TEXT,
          FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_predictions_unique_user_over
          ON predictions (match_id, user_id, innings, over_number);

        CREATE INDEX IF NOT EXISTS idx_predictions_match_innings_over_status
          ON predictions (match_id, innings, over_number, status);

        CREATE TABLE IF NOT EXISTS chat_messages (
          id TEXT PRIMARY KEY,
          match_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          user_name TEXT NOT NULL,
          text TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_chat_messages_match_created
          ON chat_messages (match_id, created_at);
      `);
    },
  },
  {
    version: 3,
    name: 'innings_summaries',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS innings_summaries (
          match_id TEXT NOT NULL,
          innings INTEGER NOT NULL CHECK (innings >= 1),
          highlights_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (match_id, innings),
          FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
        );
      `);
    },
  },
];

export function runMigrations(db: SqliteDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((row) => row.version));

  const recordMigration = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;

    const apply = db.transaction(() => {
      migration.up(db);
      recordMigration.run(migration.version, migration.name, new Date().toISOString());
    });
    apply();
  }
}
