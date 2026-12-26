import type { UserRole } from '../../../../shared/types.js';
import type { SqliteDatabase } from '../../index.js';
import type { CreateUserInput, UserRecord, UserRepository } from '../types.js';

interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  created_at: string;
}

function mapUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    createdAt: row.created_at,
  };
}

export class SqliteUserRepository implements UserRepository {
  constructor(private readonly db: SqliteDatabase) {}

  findByEmail(email: string): UserRecord | null {
    const row = this.db
      .prepare('SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = ?')
      .get(email) as UserRow | undefined;
    return row ? mapUser(row) : null;
  }

  findById(id: string): UserRecord | null {
    const row = this.db
      .prepare('SELECT id, name, email, password_hash, role, created_at FROM users WHERE id = ?')
      .get(id) as UserRow | undefined;
    return row ? mapUser(row) : null;
  }

  create(input: CreateUserInput): UserRecord {
    this.db
      .prepare(
        `INSERT INTO users (id, name, email, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(input.id, input.name, input.email, input.passwordHash, input.role, input.createdAt);

    return { ...input };
  }

  upsertAdminByEmail(input: CreateUserInput): UserRecord {
    const existing = this.findByEmail(input.email);
    if (existing) {
      this.db
        .prepare('UPDATE users SET name = ?, password_hash = ?, role = ? WHERE id = ?')
        .run(input.name, input.passwordHash, 'admin', existing.id);
      return {
        ...existing,
        name: input.name,
        passwordHash: input.passwordHash,
        role: 'admin',
      };
    }

    return this.create({ ...input, role: 'admin' });
  }
}
