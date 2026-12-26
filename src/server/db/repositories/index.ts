import type { SqliteDatabase } from '../index.js';
import type { Repositories } from './types.js';
import { SqliteBallRepository } from './sqlite/ballRepository.js';
import { SqliteMatchRepository } from './sqlite/matchRepository.js';
import { SqliteUserRepository } from './sqlite/userRepository.js';

export function createSqliteRepositories(db: SqliteDatabase): Repositories {
  return {
    users: new SqliteUserRepository(db),
    matches: new SqliteMatchRepository(db),
    balls: new SqliteBallRepository(db),
    runInTransaction<T>(fn: () => T): T {
      const tx = db.transaction(fn);
      return tx();
    },
  };
}
