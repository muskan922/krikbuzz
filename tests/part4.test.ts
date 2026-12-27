import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../src/server/app.js';
import { openDatabase, type SqliteDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/migrations.js';
import { createSqliteRepositories } from '../src/server/db/repositories/index.js';
import type { Repositories } from '../src/server/db/repositories/types.js';
import type { AiProvider } from '../src/server/services/aiProvider.js';
import { ASK_REFUSAL, AskService } from '../src/server/services/askService.js';
import { AuthService } from '../src/server/services/authService.js';
import { BallSimulator, DEMO_MATCH_ID } from '../src/server/services/ballSimulator.js';
import { CommentaryService } from '../src/server/services/commentaryService.js';
import { InningsSummaryService } from '../src/server/services/inningsSummaryService.js';
import { HybridModerationService, LocalModerationService } from '../src/server/services/moderationService.js';
import { InMemoryLiveEventHub } from '../src/server/ws/hub.js';
import { LiveWebSocketServer } from '../src/server/ws/wsServer.js';
import type { InningsSummaryEvent } from '../src/shared/types.js';

function makeFailingAi(): AiProvider {
  return {
    name: 'mock-failing',
    async generateText() {
      throw new Error('Simulated AI timeout');
    },
  };
}

function makeStubAi(response: string): AiProvider {
  return {
    name: 'mock-stub',
    async generateText() {
      return response;
    },
  };
}

describe('Part 4: AI Commentary, Ask the Match, Hybrid Moderation & Innings Summary', () => {
  let db: SqliteDatabase;
  let repos: Repositories;
  let server: http.Server;
  let app: ReturnType<typeof createApp>;
  let hub: InMemoryLiveEventHub;
  let wsServer: LiveWebSocketServer;
  let simulator: BallSimulator;
  let summaryService: InningsSummaryService;
  let wsBaseUrl: string;
  let openSockets: WebSocket[];

  beforeEach(async () => {
    openSockets = [];
    db = openDatabase(':memory:');
    runMigrations(db);
    repos = createSqliteRepositories(db);
    const authService = new AuthService(repos, {
      jwtSecret: 'test-part4-secret-key',
      jwtExpiresIn: '1h',
      bcryptRounds: 4,
    });
    hub = new InMemoryLiveEventHub();
    summaryService = new InningsSummaryService(repos, null);

    // 1 over per innings so innings completion & summary are fast to test.
    simulator = new BallSimulator(repos, {
      intervalMs: 2500,
      oversPerInnings: 1,
      random: (() => {
        // Ball 1: FOUR (0.90), Ball 2: single (0.50), Ball 3: WICKET (0.10, 0.0), Balls 4-6: dots (0.20)
        const seq = [0.9, 0.5, 0.1, 0.0, 0.2, 0.2, 0.2];
        let i = 0;
        return () => seq[i++ % seq.length];
      })(),
      onBall: (ball) => {
        hub.publishBall(ball);
        if (ball.legalBall && ball.score.legalBalls >= 6) {
          void summaryService.generateAndSave(ball.matchId, ball.innings).then((ev) => {
            if (ev) hub.publishEvent(ball.matchId, ev);
          });
        }
      },
    });
    simulator.ensureDemoMatch();

    const askService = new AskService(repos, null, { oversPerInnings: 1 });
    const moderationService = new HybridModerationService(new LocalModerationService(), null);

    app = createApp({
      repos,
      authService,
      simulator,
      askService,
      summaryService,
      moderationService,
      hub,
      clientDistDir: '/nonexistent-dist-for-part4-tests',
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

  it('1-2. Every simulated ball has grounded single-line commentary and AI rejects hallucinated numbers', async () => {
    const balls = [];
    for (let i = 0; i < 6; i += 1) {
      const ball = simulator.simulateNextBall(DEMO_MATCH_ID);
      balls.push(ball);
      expect(ball.commentary.length).toBeGreaterThan(10);
      expect(ball.commentary).not.toContain('\n');
      expect(ball.commentary).toContain(ball.batter);
      expect(ball.commentary).toContain(ball.bowler);
      expect(ball.commentary).toContain(`${ball.over}.${ball.ballInOver}`);
    }

    // Hallucinated number ("150 km/h" / "99th career match") must be rejected.
    const hallucinating = new CommentaryService(
      repos,
      makeStubAi('0.1 Surya Krishnan bowls a 150 km/h thunderbolt in his 99th match!')
    );
    expect(await hallucinating.enhance(balls[0])).toBeNull();

    // Valid grounded enhancement persists and returns event.
    const groundedText = `0.1 ${balls[0].bowler} sends it to ${balls[0].batter} for 4 runs, score ${balls[0].score.runs}/${balls[0].score.wickets}.`;
    const grounded = new CommentaryService(repos, makeStubAi(groundedText));
    const enhanced = await grounded.enhance(balls[0]);
    expect(enhanced).toEqual({
      type: 'commentary',
      matchId: DEMO_MATCH_ID,
      seq: balls[0].seq,
      commentary: groundedText,
    });
    expect(repos.balls.findSince(DEMO_MATCH_ID, 0)[0].commentary).toBe(groundedText);
  });

  it('3-7. Ask the Match returns accurate score, top scorer, top bowler, and refuses unsupported questions without an AI key', async () => {
    for (let i = 0; i < 6; i += 1) {
      simulator.simulateNextBall(DEMO_MATCH_ID);
    }

    // 3. Score (4 + 1 + 0 + 0 + 0 + 0 = 5/1 in 1.0 overs)
    const scoreRes = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .send({ question: 'What is the current score?' });
    expect(scoreRes.status).toBe(200);
    expect(scoreRes.body.answer).toContain('5/1');
    expect(scoreRes.body.answer).toContain('1.0');

    // 4. Top scorer (Aarav Sharma hit 4 + 1 = 5 runs)
    const topBatterRes = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .send({ question: 'Who is the top scorer?' });
    expect(topBatterRes.status).toBe(200);
    expect(topBatterRes.body.answer).toContain('Aarav Sharma');
    expect(topBatterRes.body.answer).toContain('5 runs');

    // 5. Bowler with most wickets (Surya Krishnan took 1 wicket)
    const topBowlerRes = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .send({ question: 'Which bowler has the most wickets?' });
    expect(topBowlerRes.status).toBe(200);
    expect(topBowlerRes.body.answer).toContain('Surya Krishnan');
    expect(topBowlerRes.body.answer).toContain('1 wicket');

    // Natural player-specific, boundary, crease, and Hinglish questions work from stored data
    const playerRes = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .send({ question: 'How many runs did Aarav Sharma score?' });
    expect(playerRes.status).toBe(200);
    expect(playerRes.body.answer).toContain('Aarav Sharma');
    expect(playerRes.body.answer).toContain('5 runs');

    const hinglishRes = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .send({ question: 'score kya hai' });
    expect(hinglishRes.status).toBe(200);
    expect(hinglishRes.body.answer).toContain('5/1');

    const boundaryRes = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .send({ question: 'How many fours were hit?' });
    expect(boundaryRes.status).toBe(200);
    expect(boundaryRes.body.answer).toContain('1 four');

    // 6. Refuses unsupported questions & target when no target exists in innings 1
    const unsupportedRes = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .send({ question: 'What is the weather tomorrow at the stadium?' });
    expect(unsupportedRes.status).toBe(200);
    expect(unsupportedRes.body.answer).toBe(ASK_REFUSAL);

    const targetRes = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/ask`)
      .send({ question: 'What is the target?' });
    expect(targetRes.status).toBe(200);
    expect(targetRes.body.answer).toBe(ASK_REFUSAL);
  });

  it('8-9. AI failures fall back safely across Ask, Commentary, and Moderation; abusive chat still returns 422', async () => {
    simulator.simulateNextBall(DEMO_MATCH_ID);

    const failingAsk = new AskService(repos, makeFailingAi(), { oversPerInnings: 1 });
    const askFallback = await failingAsk.ask(DEMO_MATCH_ID, 'What is the score?');
    expect(askFallback.answer).toContain('4/0');

    const failingMod = new HybridModerationService(new LocalModerationService(), makeFailingAi());
    const allowedCricket = await failingMod.check('Great shot! This bowling is terrible today.');
    expect(allowedCricket.allowed).toBe(true);

    const blockedLocal = await failingMod.check('You bastard, go die!');
    expect(blockedLocal.allowed).toBe(false);

    // Abusive chat via HTTP still returns 422.
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Chat Tester',
      email: 'chattester@test.com',
      password: 'Password123!',
    });
    const chatRes = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${signup.body.token as string}`)
      .send({ text: 'I will kill you stupid asshole' });
    expect(chatRes.status).toBe(422);
  });

  it('10. Innings summary has exactly 3 grounded highlights and broadcasts over WebSocket', async () => {
    const ws = new WebSocket(`${wsBaseUrl}?matchId=${DEMO_MATCH_ID}&since=0`);
    openSockets.push(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    const summaryPromise = new Promise<InningsSummaryEvent>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for innings_summary')), 2000);
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString('utf8'));
        if (msg.type === 'innings_summary') {
          clearTimeout(timer);
          resolve(msg as InningsSummaryEvent);
        }
      });
    });

    // Complete 1-over innings
    for (let i = 0; i < 6; i += 1) {
      simulator.simulateNextBall(DEMO_MATCH_ID);
    }

    const summaryEvent = await summaryPromise;
    expect(summaryEvent.matchId).toBe(DEMO_MATCH_ID);
    expect(summaryEvent.innings).toBe(1);
    expect(summaryEvent.highlights).toHaveLength(3);
    for (const line of summaryEvent.highlights) {
      expect(typeof line).toBe('string');
      expect(line.trim().length).toBeGreaterThan(0);
    }

    const getRes = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/summaries`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.summaries).toHaveLength(1);
    expect(getRes.body.summaries[0].highlights).toHaveLength(3);
  });
});
