import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import type { AuthResponse, SafeUser, UserRole } from '../../shared/types.js';
import type { AdminSeedConfig } from '../config.js';
import type { Repositories, UserRecord } from '../db/repositories/types.js';

export interface TokenPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

export class AuthError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export function toSafeUser(user: UserRecord): SafeUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class AuthService {
  constructor(
    private readonly repos: Repositories,
    private readonly options: {
      jwtSecret: string;
      jwtExpiresIn: string;
      bcryptRounds: number;
    }
  ) {}

  async signup(input: { name: string; email: string; password: string }): Promise<AuthResponse> {
    const email = normalizeEmail(input.email);
    const name = input.name.trim();

    if (this.repos.users.findByEmail(email)) {
      throw new AuthError(409, 'An account with this email already exists.');
    }

    const passwordHash = await bcrypt.hash(input.password, this.options.bcryptRounds);
    let user: UserRecord;
    try {
      user = this.repos.users.create({
        id: crypto.randomUUID(),
        name,
        email,
        passwordHash,
        // Public signup always assigns the fan role regardless of request payload.
        role: 'fan',
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AuthError(409, 'An account with this email already exists.');
      }
      throw err;
    }

    const safeUser = toSafeUser(user);
    return {
      token: this.signToken(safeUser),
      user: safeUser,
    };
  }

  async login(input: { email: string; password: string }): Promise<AuthResponse> {
    const email = normalizeEmail(input.email);
    const user = this.repos.users.findByEmail(email);

    if (!user) {
      throw new AuthError(401, 'Invalid email or password.');
    }

    const passwordMatches = await bcrypt.compare(input.password, user.passwordHash);
    if (!passwordMatches) {
      throw new AuthError(401, 'Invalid email or password.');
    }

    const safeUser = toSafeUser(user);
    return {
      token: this.signToken(safeUser),
      user: safeUser,
    };
  }

  async seedAdmin(adminSeed: AdminSeedConfig | null): Promise<SafeUser | null> {
    if (!adminSeed) return null;

    const email = normalizeEmail(adminSeed.email);
    const passwordHash = await bcrypt.hash(adminSeed.password, this.options.bcryptRounds);
    const admin = this.repos.users.upsertAdminByEmail({
      id: crypto.randomUUID(),
      name: adminSeed.name.trim(),
      email,
      passwordHash,
      role: 'admin',
      createdAt: new Date().toISOString(),
    });

    return toSafeUser(admin);
  }

  signToken(user: SafeUser): string {
    const payload: TokenPayload = {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
    return jwt.sign(payload, this.options.jwtSecret, {
      expiresIn: this.options.jwtExpiresIn as jwt.SignOptions['expiresIn'],
    });
  }

  verifyToken(token: string): TokenPayload {
    try {
      const decoded = jwt.verify(token, this.options.jwtSecret);
      if (
        typeof decoded !== 'object' ||
        decoded === null ||
        typeof decoded.sub !== 'string' ||
        typeof decoded.email !== 'string' ||
        typeof decoded.name !== 'string' ||
        (decoded.role !== 'fan' && decoded.role !== 'admin')
      ) {
        throw new AuthError(401, 'Invalid authentication token.');
      }

      return {
        sub: decoded.sub,
        email: decoded.email,
        name: decoded.name,
        role: decoded.role,
      };
    } catch (err) {
      if (err instanceof AuthError) throw err;
      throw new AuthError(401, 'Invalid or expired authentication token.');
    }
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
