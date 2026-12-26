import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { openDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/migrations.js';
import { createSqliteRepositories } from '../src/server/db/repositories/index.js';
import { AuthService } from '../src/server/services/authService.js';
import { BallSimulator, DEMO_MATCH_ID } from '../src/server/services/ballSimulator.js';
import { InningsSummaryService } from '../src/server/services/inningsSummaryService.js';
import { PredictionService } from '../src/server/services/predictionService.js';

describe('Part 5: Restart Persistence, Error Handling & Security Reliability', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  function makeTempDbPath(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-persist-'));
    tempDirs.push(dir);
    return path.join(dir, 'krikbuzz.db');
  }

  function bootInstance(dbPath: string) {
    const db = openDatabase(dbPath);
    runMigrations(db);
    const repos = createSqliteRepositories(db);
    const authService = new AuthService(repos, {
      jwtSecret: 'persist-test-secret-key-0123456789',
      jwtExpiresIn: '1h',
      bcryptRounds: 4,
    });
    const predictionService = new PredictionService(repos, { oversPerInnings: 1 });
    const summaryService = new InningsSummaryService(repos, null);
    const simulator = new BallSimulator(repos, {
      intervalMs: 2500,
      oversPerInnings: 1,
      random: () => 0.5, // always 1 run, legal ball -> 6 runs per over
      onBall: (ball) => {
        if (ball.legalBall && ball.score.legalBalls % 6 === 0) {
          predictionService.scoreOver(ball.matchId, ball.innings, ball.over);
        }
      },
    });
    simulator.ensureDemoMatch();
    const app = createApp({
      repos,
      authService,
      simulator,
      predictionService,
      summaryService,
      clientDistDir: '/nonexistent-dist',
    });

    return { db, repos, app, simulator, predictionService, summaryService };
  }

  it('persists users, balls, predictions, leaderboard, chat, and summaries across server restart without double-scoring', async () => {
    const dbPath = makeTempDbPath();

    // --- Boot #1 ---
    const first = bootInstance(dbPath);
    const signupRes = await request(first.app).post('/api/auth/signup').send({
      name: 'Persist Fan',
      email: 'persist@test.com',
      password: 'Password123!',
    });
    expect(signupRes.status).toBe(201);
    const token = signupRes.body.token as string;

    // Predict innings 1, over 0 (actual will be 6 -> bucket 6-10 -> 10 pts)
    const predRes = await request(first.app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(predRes.status).toBe(201);

    // Send a chat message
    const chatRes = await request(first.app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Excited for the match!' });
    expect(chatRes.status).toBe(201);

    // Complete over 0 (6 balls -> triggers scoring) & generate innings summary
    for (let i = 0; i < 6; i += 1) {
      first.simulator.simulateNextBall(DEMO_MATCH_ID);
    }
    await first.summaryService.generateAndSave(DEMO_MATCH_ID, 1);

    // Shut down Boot #1 completely
    first.simulator.stop();
    first.db.close();

    // --- Boot #2 (reopening the exact same SQLite file) ---
    const second = bootInstance(dbPath);
    try {
      // User can still log in
      const loginRes = await request(second.app).post('/api/auth/login').send({
        email: 'persist@test.com',
        password: 'Password123!',
      });
      expect(loginRes.status).toBe(200);

      // Re-scoring over 0 after restart MUST be a no-op (zero double points)
      const rescore = second.predictionService.scoreOver(DEMO_MATCH_ID, 1, 0);
      expect(rescore.scoredCount).toBe(0);

      const lbRes = await request(second.app).get(`/api/matches/${DEMO_MATCH_ID}/leaderboard`);
      expect(lbRes.status).toBe(200);
      expect(lbRes.body.leaderboard).toHaveLength(1);
      expect(lbRes.body.leaderboard[0].totalPoints).toBe(10);

      // Balls persist and next simulated ball strictly continues seq from 6 -> 7 in innings 2
      const nextBall = second.simulator.simulateNextBall(DEMO_MATCH_ID);
      expect(nextBall.seq).toBe(7);
      expect(nextBall.innings).toBe(2);

      // Chat persists
      const historyRes = await request(second.app).get(`/api/matches/${DEMO_MATCH_ID}/chat`);
      expect(historyRes.status).toBe(200);
      expect(historyRes.body.messages.map((m: { text: string }) => m.text)).toEqual([
        'Excited for the match!',
      ]);

      // Innings summary persists
      const sumRes = await request(second.app).get(`/api/matches/${DEMO_MATCH_ID}/summaries`);
      expect(sumRes.status).toBe(200);
      expect(sumRes.body.summaries).toHaveLength(1);
      expect(sumRes.body.summaries[0].highlights).toHaveLength(3);
    } finally {
      second.simulator.stop();
      second.db.close();
    }
  });

  it('returns clean JSON errors for invalid JSON, bad IDs, invalid seq, oversized chat, and bad tokens', async () => {
    const inst = bootInstance(makeTempDbPath());
    try {
      // Malformed JSON body
      const badJson = await request(inst.app)
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send('{invalid-json');
      expect(badJson.status).toBe(400);
      expect(badJson.body.error).toBeTruthy();

      // Invalid match ID characters
      const badMatchId = await request(inst.app).get('/api/matches/bad!id/balls');
      expect(badMatchId.status).toBe(400);
      expect(badMatchId.body.error).toBeTruthy();

      // Invalid since parameter
      const badSince = await request(inst.app).get(`/api/matches/${DEMO_MATCH_ID}/balls?since=abc`);
      expect(badSince.status).toBe(400);
      expect(badSince.body.error).toBeTruthy();

      // Unknown API route returns JSON 404
      const unknownApi = await request(inst.app).get('/api/nonexistent-endpoint');
      expect(unknownApi.status).toBe(404);
      expect(unknownApi.body.error).toBeTruthy();

      // Invalid Bearer token returns 401
      const badToken = await request(inst.app)
        .post(`/api/matches/${DEMO_MATCH_ID}/simulate`)
        .set('Authorization', 'Bearer not-a-valid-jwt');
      expect(badToken.status).toBe(401);
      expect(badToken.body.error).toBeTruthy();

      // Oversized chat message returns 400
      const fan = await request(inst.app).post('/api/auth/signup').send({
        name: '<img src=x onerror=alert(1)>',
        email: 'xss@test.com',
        password: 'Password123!',
      });
      expect(fan.status).toBe(201);
      const tooLong = await request(inst.app)
        .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${fan.body.token as string}`)
        .send({ text: 'a'.repeat(300) });
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.error).toBeTruthy();

      // XSS string in chat is stored verbatim as plain text (never crashes, escaped by React JSX)
      const xssChat = await request(inst.app)
        .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${fan.body.token as string}`)
        .send({ text: '<script>alert("xss")</script> great game' });
      expect(xssChat.status).toBe(201);
      expect(xssChat.body.text).toBe('<script>alert("xss")</script> great game');

      // Ask endpoint handles XSS text safely as refusal
      const xssAsk = await request(inst.app)
        .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
        .send({ question: '<script>alert(1)</script>' });
      expect(xssAsk.status).toBe(200);
      expect(xssAsk.body.answer).toBe("I can't answer that from the stored match data.");
    } finally {
      inst.simulator.stop();
      inst.db.close();
    }
  });
});
