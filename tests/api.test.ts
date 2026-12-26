import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { openDatabase, type SqliteDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/migrations.js';
import { createSqliteRepositories } from '../src/server/db/repositories/index.js';
import { AuthService } from '../src/server/services/authService.js';
import { BallSimulator, DEMO_MATCH_ID } from '../src/server/services/ballSimulator.js';
import type { BallEvent } from '../src/shared/types.js';

const TEST_ADMIN = {
  name: 'Match Admin',
  email: 'admin@krikbuzz.test',
  password: 'AdminPassword123!',
};

describe('Krikbuzz Live REST API (Part 1)', () => {
  let db: SqliteDatabase;
  let app: ReturnType<typeof createApp>;
  let simulator: BallSimulator;

  beforeEach(async () => {
    db = openDatabase(':memory:');
    runMigrations(db);
    const repos = createSqliteRepositories(db);
    const authService = new AuthService(repos, {
      jwtSecret: 'test-only-secret-key-for-vitest',
      jwtExpiresIn: '1h',
      bcryptRounds: 4,
    });
    await authService.seedAdmin(TEST_ADMIN);

    simulator = new BallSimulator(repos, {
      intervalMs: 2500,
      oversPerInnings: 20,
    });
    simulator.ensureDemoMatch();

    app = createApp({
      repos,
      authService,
      simulator,
      clientDistDir: '/nonexistent-dist-for-api-tests',
    });
  });

  afterEach(() => {
    simulator.stop();
    db.close();
  });

  it('1. GET /api/health returns exactly { status: "ok" }', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(Object.keys(res.body)).toEqual(['status']);
  });

  it('2. POST /api/auth/signup returns token and safe user without password hash', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'Fan@Example.com',
      password: 'Password123!',
      name: 'Cricket Fan',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toEqual({
      id: expect.any(String),
      email: 'fan@example.com',
      name: 'Cricket Fan',
      role: 'fan',
    });
    expect(res.body.user).not.toHaveProperty('password_hash');
    expect(res.body.user).not.toHaveProperty('passwordHash');
  });

  it('3. POST /api/auth/login works for valid credentials and fails for wrong password', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'login@example.com',
      password: 'CorrectPassword1!',
      name: 'Login User',
    });

    const ok = await request(app).post('/api/auth/login').send({
      email: 'login@example.com',
      password: 'CorrectPassword1!',
    });
    expect(ok.status).toBe(200);
    expect(typeof ok.body.token).toBe('string');
    expect(ok.body.user.email).toBe('login@example.com');
    expect(ok.body.user.role).toBe('fan');

    const bad = await request(app).post('/api/auth/login').send({
      email: 'login@example.com',
      password: 'WrongPassword!',
    });
    expect(bad.status).toBe(401);
    expect(bad.body.error).toBeTruthy();
  });

  it('4. Duplicate signup fails with 409', async () => {
    const first = await request(app).post('/api/auth/signup').send({
      email: 'dup@example.com',
      password: 'Password123!',
      name: 'First',
    });
    expect(first.status).toBe(201);

    const second = await request(app).post('/api/auth/signup').send({
      email: 'DUP@example.com',
      password: 'OtherPassword123!',
      name: 'Second',
    });
    expect(second.status).toBe(409);
    expect(second.body.error).toBeTruthy();
  });

  it('5. Public signup cannot create an admin account', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'sneaky@example.com',
      password: 'Password123!',
      name: 'Sneaky User',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');
  });

  it('6. Fan cannot simulate (403), unauthenticated cannot simulate (401), admin can (201)', async () => {
    const unauth = await request(app).post(`/api/matches/${DEMO_MATCH_ID}/simulate`);
    expect(unauth.status).toBe(401);

    const fanSignup = await request(app).post('/api/auth/signup').send({
      email: 'fan2@example.com',
      password: 'Password123!',
      name: 'Regular Fan',
    });
    const fanToken = fanSignup.body.token as string;

    const fanAttempt = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanAttempt.status).toBe(403);

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: TEST_ADMIN.email,
      password: TEST_ADMIN.password,
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('admin');
    const adminToken = adminLogin.body.token as string;

    const adminSim = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminSim.status).toBe(201);
    expect(adminSim.body).toMatchObject({
      type: 'ball',
      seq: 1,
      matchId: DEMO_MATCH_ID,
      innings: 1,
      score: {
        runs: expect.any(Number),
        wickets: expect.any(Number),
        overs: expect.any(String),
        legalBalls: expect.any(Number),
        runRate: expect.any(Number),
      },
    });
  });

  it('7. GET /api/matches includes always-live demo match', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    const demo = res.body.matches.find((m: { id: string }) => m.id === DEMO_MATCH_ID);
    expect(demo).toBeDefined();
    expect(demo.status).toBe('live');
  });

  it('8. GET /api/matches/:id/balls respects since, orders ascending, and validates inputs', async () => {
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: TEST_ADMIN.email,
      password: TEST_ADMIN.password,
    });
    const adminToken = adminLogin.body.token as string;

    for (let i = 0; i < 4; i += 1) {
      await request(app)
        .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
        .set('Authorization', `Bearer ${adminToken}`);
    }

    const all = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls`);
    expect(all.status).toBe(200);
    expect(all.body.balls.map((b: BallEvent) => b.seq)).toEqual([1, 2, 3, 4]);

    const sinceTwo = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=2`);
    expect(sinceTwo.status).toBe(200);
    expect(sinceTwo.body.balls.map((b: BallEvent) => b.seq)).toEqual([3, 4]);

    const invalidSince = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=-1`);
    expect(invalidSince.status).toBe(400);

    const missingMatch = await request(app).get('/api/matches/does-not-exist/balls');
    expect(missingMatch.status).toBe(404);
  });
});
