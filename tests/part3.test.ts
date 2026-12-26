import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../src/server/app.js';
import { openDatabase, type SqliteDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/migrations.js';
import { createSqliteRepositories } from '../src/server/db/repositories/index.js';
import { AuthService } from '../src/server/services/authService.js';
import { BallSimulator, DEMO_MATCH_ID } from '../src/server/services/ballSimulator.js';
import { LocalModerationService } from '../src/server/services/moderationService.js';
import { PredictionService, scorePredictionBucket } from '../src/server/services/predictionService.js';
import { SlidingWindowRateLimiter } from '../src/server/services/rateLimiter.js';
import { InMemoryLiveEventHub } from '../src/server/ws/hub.js';
import { LiveWebSocketServer } from '../src/server/ws/wsServer.js';
import type { ChatEvent, LeaderboardEvent } from '../src/shared/types.js';

function createDeterministicRng(value: number): () => number {
  return () => value;
}

describe('Part 3: Predictions, Leaderboard, Chat, Rate Limit & Moderation', () => {
  let db: SqliteDatabase;
  let server: http.Server;
  let app: ReturnType<typeof createApp>;
  let hub: InMemoryLiveEventHub;
  let wsServer: LiveWebSocketServer;
  let simulator: BallSimulator;
  let predictionService: PredictionService;
  let wsBaseUrl: string;
  let fakeNow: number;
  let openSockets: WebSocket[];

  beforeEach(async () => {
    fakeNow = 1_700_000_000_000;
    openSockets = [];
    db = openDatabase(':memory:');
    runMigrations(db);
    const repos = createSqliteRepositories(db);
    const authService = new AuthService(repos, {
      jwtSecret: 'test-part3-secret-key',
      jwtExpiresIn: '1h',
      bcryptRounds: 4,
    });
    hub = new InMemoryLiveEventHub();
    predictionService = new PredictionService(repos, { oversPerInnings: 20 });
    const moderationService = new LocalModerationService();
    const chatRateLimiter = new SlidingWindowRateLimiter({
      maxRequests: 5,
      windowMs: 10_000,
      now: () => fakeNow,
    });

    // RNG = 0.5 always produces a single (1 run, legal ball) -> 6 runs per over.
    simulator = new BallSimulator(repos, {
      intervalMs: 2500,
      oversPerInnings: 20,
      random: createDeterministicRng(0.5),
      onBall: (ball) => {
        hub.publishBall(ball);
        if (ball.legalBall && ball.score.legalBalls % 6 === 0) {
          const scored = predictionService.scoreOver(ball.matchId, ball.innings, ball.over);
          if (scored.event) {
            hub.publishEvent(ball.matchId, scored.event);
          }
        }
      },
    });
    simulator.ensureDemoMatch();

    app = createApp({
      repos,
      authService,
      simulator,
      predictionService,
      moderationService,
      chatRateLimiter,
      hub,
      clientDistDir: '/nonexistent-dist-for-part3-tests',
    });

    server = http.createServer(app);
    wsServer = new LiveWebSocketServer({ server, repos, hub, path: '/ws' });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  afterEach(async () => {
    simulator.stop();
    for (const ws of openSockets) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    }
    await wsServer.close();
    hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  async function signupFan(name: string, email: string): Promise<{ token: string; id: string }> {
    const res = await request(app).post('/api/auth/signup').send({
      name,
      email,
      password: 'Password123!',
    });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, id: res.body.user.id as string };
  }

  function connectWs(): Promise<WebSocket> {
    const ws = new WebSocket(`${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=0`);
    openSockets.push(ws);
    return new Promise((resolve, reject) => {
      ws.once('open', () => resolve(ws));
      ws.once('error', reject);
    });
  }

  it('1-5. Prediction auth, duplicate, late locking, and bucket validation', async () => {
    // 2. Guest cannot predict
    const guest = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(guest.status).toBe(401);

    const alice = await signupFan('Alice', 'alice@test.com');

    // 5. Invalid bucket rejected with 400
    const badBucket = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ innings: 1, over: 0, bucket: '12-20' });
    expect(badBucket.status).toBe(400);

    // 1. Authenticated user predicts next over (innings 1, over 0)
    const created = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      matchId: DEMO_MATCH_ID,
      userId: alice.id,
      innings: 1,
      over: 0,
      bucket: '6-10',
      status: 'pending',
      points: null,
    });

    // 3. Duplicate prediction rejected with 409
    const duplicate = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(duplicate.status).toBe(409);

    // Bowl first ball of over 0 -> locks over 0 immediately!
    simulator.simulateNextBall(DEMO_MATCH_ID);
    const bob = await signupFan('Bob', 'bob@test.com');

    // 4. Late prediction for started over 0 rejected with 409
    const late = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(late.status).toBe(409);

    // Over 1 is now the open target for Bob.
    const futureWrong = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ innings: 1, over: 5, bucket: '6-10' });
    expect(futureWrong.status).toBe(400);

    const nextOpen = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(nextOpen.status).toBe(201);
  });

  it('6-8. Scoring awards 10 exact, 3 adjacent, 0 non-adjacent', () => {
    expect(scorePredictionBucket('0-5', 3)).toBe(10);
    expect(scorePredictionBucket('6-10', 8)).toBe(10);
    expect(scorePredictionBucket('11+', 15)).toBe(10);

    expect(scorePredictionBucket('0-5', 7)).toBe(3);
    expect(scorePredictionBucket('6-10', 2)).toBe(3);
    expect(scorePredictionBucket('6-10', 12)).toBe(3);
    expect(scorePredictionBucket('11+', 9)).toBe(3);

    expect(scorePredictionBucket('0-5', 11)).toBe(0);
    expect(scorePredictionBucket('11+', 0)).toBe(0);
  });

  it('9-10. Idempotent scoring, WS leaderboard broadcast, and tie-break ordering', async () => {
    const zoe = await signupFan('Zoe', 'zoe@test.com');
    const amy = await signupFan('Amy', 'amy@test.com');
    const ben = await signupFan('Ben', 'ben@test.com');

    // Actual runs in over 0 will be 6 (bucket "6-10")
    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${zoe.token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' }); // 10 pts (exact)
    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${amy.token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' }); // 10 pts (exact)
    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${ben.token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' }); // 3 pts (adjacent)

    const ws = await connectWs();
    const lbEventPromise = new Promise<LeaderboardEvent>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for leaderboard WS event')), 2000);
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString('utf8'));
        if (msg.type === 'leaderboard') {
          clearTimeout(timer);
          resolve(msg as LeaderboardEvent);
        }
      });
    });

    // Simulate 6 balls to complete over 0.
    for (let i = 0; i < 6; i += 1) {
      simulator.simulateNextBall(DEMO_MATCH_ID);
    }

    const lbEvent = await lbEventPromise;
    expect(lbEvent.matchId).toBe(DEMO_MATCH_ID);
    expect(lbEvent.actualRuns).toBe(6);

    // 9. Scoring again must NOT double points.
    const secondRun = predictionService.scoreOver(DEMO_MATCH_ID, 1, 0);
    expect(secondRun.scoredCount).toBe(0);
    expect(secondRun.event).toBeNull();

    // 10. Leaderboard sorted by totalPoints DESC, correctPredictions DESC, name ASC.
    const lbRes = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/leaderboard`);
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toEqual([
      { userId: amy.id, name: 'Amy', totalPoints: 10, correctPredictions: 1, totalScoredPredictions: 1 },
      { userId: zoe.id, name: 'Zoe', totalPoints: 10, correctPredictions: 1, totalScoredPredictions: 1 },
      { userId: ben.id, name: 'Ben', totalPoints: 3, correctPredictions: 0, totalScoredPredictions: 1 },
    ]);
  });

  it('11-15. Chat auth, broadcast, per-user rate limit (429), moderation (422), and history order', async () => {
    // 12. Guest cannot send chat
    const guest = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .send({ text: 'Hello!' });
    expect(guest.status).toBe(401);

    const fan1 = await signupFan('Fan One', 'fan1@test.com');
    const fan2 = await signupFan('Fan Two', 'fan2@test.com');

    const ws = await connectWs();
    const receivedChat: ChatEvent[] = [];
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString('utf8'));
      if (msg.type === 'chat') receivedChat.push(msg as ChatEvent);
    });

    // 11. Normal cricket talk and mild slang are allowed.
    const m1 = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${fan1.token}`)
      .send({ text: 'What a killer yorker! This bowling sucks today tbh.' });
    expect(m1.status).toBe(201);
    expect(m1.body.type).toBe('chat');

    // Send 4 more messages from fan1 inside the 10s window (total = 5).
    for (let i = 2; i <= 5; i += 1) {
      fakeNow += 100;
      const res = await request(app)
        .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${fan1.token}`)
        .send({ text: `Cheer message ${i}` });
      expect(res.status).toBe(201);
    }

    // 13. 6th message from fan1 within 10s returns 429.
    const rateLimited = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${fan1.token}`)
      .send({ text: 'Too fast!' });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error).toBeTruthy();

    // Per-user limit: fan2 is NOT blocked!
    const fan2Ok = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ text: 'Nice shot!' });
    expect(fan2Ok.status).toBe(201);

    // 14. Abusive message returns 422 and is neither stored nor broadcast.
    const blocked = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ text: 'You fucking idiot, go die!' });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error).toBeTruthy();

    // 15. Chat history returns accepted messages in chronological order, excluding blocked/429.
    const history = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/chat?limit=20`);
    expect(history.status).toBe(200);
    expect(history.body.messages).toHaveLength(6);
    expect(history.body.messages[0].text).toBe('What a killer yorker! This bowling sucks today tbh.');
    expect(history.body.messages[5].text).toBe('Nice shot!');

    const limitedHistory = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/chat?limit=2`);
    expect(limitedHistory.status).toBe(200);
    expect(limitedHistory.body.messages.map((m: { text: string }) => m.text)).toEqual([
      'Cheer message 5',
      'Nice shot!',
    ]);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(receivedChat).toHaveLength(6);
  });
});
