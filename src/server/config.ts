import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

export interface AdminSeedConfig {
  name: string;
  email: string;
  password: string;
}

export type AiProviderKind = 'gemini' | 'groq' | 'openrouter' | 'none';

export interface AiConfig {
  provider: AiProviderKind;
  geminiApiKey: string;
  geminiModel: string;
  timeoutMs: number;
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  jwtSecret: string;
  jwtExpiresIn: string;
  databasePath: string;
  bcryptRounds: number;
  adminSeed: AdminSeedConfig | null;
  simEnabled: boolean;
  simIntervalMs: number;
  simOversPerInnings: number;
  ai: AiConfig;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return fallback;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseAiProvider(value: string | undefined): AiProviderKind {
  const normalized = value?.trim().toLowerCase() || 'gemini';
  if (normalized === 'none' || normalized === 'off' || normalized === 'disabled') return 'none';
  if (normalized === 'groq') return 'groq';
  if (normalized === 'openrouter') return 'openrouter';
  return 'gemini';
}

function getOrCreateDevJwtSecret(databasePath: string): string {
  const secretFile = path.join(path.dirname(databasePath), '.dev-jwt-secret');
  try {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    // Generate a new persisted dev secret below.
  }

  const generated = crypto.randomBytes(48).toString('hex');
  try {
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  } catch {
    // Fall back to in-memory generated secret if directory is read-only.
  }
  return generated;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const port = parsePositiveInt(env.PORT, 3000);
  const databasePath = env.DATABASE_PATH?.trim()
    ? path.resolve(env.DATABASE_PATH.trim())
    : path.resolve('data/krikbuzz.db');

  let jwtSecret = env.JWT_SECRET?.trim() || '';
  if (!jwtSecret) {
    if (nodeEnv === 'production') {
      throw new Error('JWT_SECRET environment variable is required in production.');
    }
    jwtSecret =
      nodeEnv === 'test'
        ? crypto.randomBytes(32).toString('hex')
        : getOrCreateDevJwtSecret(databasePath);
  }

  const jwtExpiresIn = env.JWT_EXPIRES_IN?.trim() || '24h';

  const adminName = env.ADMIN_NAME?.trim() || '';
  const adminEmail = env.ADMIN_EMAIL?.trim() || '';
  const adminPassword = env.ADMIN_PASSWORD || '';
  const adminSeed: AdminSeedConfig | null =
    adminName && adminEmail && adminPassword
      ? { name: adminName, email: adminEmail.toLowerCase(), password: adminPassword }
      : null;

  const simEnabled = parseBoolean(env.SIM_ENABLED, true);
  // Always generate at least one ball every 3 seconds when simulating.
  const requestedInterval = parsePositiveInt(env.SIM_INTERVAL_MS, 2500);
  const simIntervalMs = Math.min(Math.max(requestedInterval, 250), 3000);
  const simOversPerInnings = parsePositiveInt(env.SIM_OVERS_PER_INNINGS, 20);

  const ai: AiConfig = {
    provider: parseAiProvider(env.AI_PROVIDER),
    geminiApiKey: env.GEMINI_API_KEY?.trim() || '',
    geminiModel: env.GEMINI_MODEL?.trim() || 'gemini-2.0-flash',
    timeoutMs: Math.min(Math.max(parsePositiveInt(env.AI_TIMEOUT_MS, 4000), 500), 15_000),
  };

  return {
    nodeEnv,
    port,
    jwtSecret,
    jwtExpiresIn,
    databasePath,
    bcryptRounds: nodeEnv === 'test' ? 4 : 10,
    adminSeed,
    simEnabled,
    simIntervalMs,
    simOversPerInnings,
    ai,
  };
}
