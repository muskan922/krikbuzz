import http from 'node:http';
import path from 'node:path';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/index.js';
import { runMigrations } from './db/migrations.js';
import { createSqliteRepositories } from './db/repositories/index.js';
import { AuthService } from './services/authService.js';
import { BallSimulator } from './services/ballSimulator.js';
import { LocalModerationService } from './services/moderationService.js';
import { PredictionService } from './services/predictionService.js';
import { SlidingWindowRateLimiter } from './services/rateLimiter.js';
import { InMemoryLiveEventHub } from './ws/hub.js';
import { LiveWebSocketServer } from './ws/wsServer.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  runMigrations(db);

  const repos = createSqliteRepositories(db);
  const authService = new AuthService(repos, {
    jwtSecret: config.jwtSecret,
    jwtExpiresIn: config.jwtExpiresIn,
    bcryptRounds: config.bcryptRounds,
  });

  const seededAdmin = await authService.seedAdmin(config.adminSeed);
  if (seededAdmin) {
    console.log(`[auth] Seeded admin account: ${seededAdmin.email}`);
  } else {
    console.log('[auth] No ADMIN_* variables set; admin seeding skipped.');
  }

  const hub = new InMemoryLiveEventHub();
  const predictionService = new PredictionService(repos, {
    oversPerInnings: config.simOversPerInnings,
  });
  const moderationService = new LocalModerationService();
  const chatRateLimiter = new SlidingWindowRateLimiter({
    maxRequests: 5,
    windowMs: 10_000,
  });

  const maxLegalBallsPerInnings = config.simOversPerInnings * 6;
  const simulator = new BallSimulator(repos, {
    intervalMs: config.simIntervalMs,
    oversPerInnings: config.simOversPerInnings,
    onBall: (ball) => {
      hub.publishBall(ball);

      // Score predictions idempotently whenever an over completes or an innings ends.
      const overCompleted = ball.legalBall && ball.score.legalBalls % 6 === 0;
      const inningsEnded =
        ball.score.wickets >= 10 || ball.score.legalBalls >= maxLegalBallsPerInnings;
      if (overCompleted || inningsEnded) {
        try {
          const result = predictionService.scoreOver(ball.matchId, ball.innings, ball.over);
          if (result.event) {
            hub.publishEvent(ball.matchId, result.event);
          }
        } catch (err) {
          console.error('[predictions] Failed to score over:', err);
        }
      }
    },
  });

  simulator.ensureDemoMatch();

  const clientDistDir = path.resolve(process.cwd(), 'dist/client');
  const app = createApp({
    repos,
    authService,
    simulator,
    predictionService,
    moderationService,
    chatRateLimiter,
    hub,
    clientDistDir,
  });
  const server = http.createServer(app);
  const wsServer = new LiveWebSocketServer({
    server,
    repos,
    hub,
    path: '/ws',
  });

  if (config.simEnabled) {
    simulator.start();
    console.log(
      `[simulator] Started demo match simulation (every ${config.simIntervalMs}ms, ${config.simOversPerInnings} overs/innings).`
    );
  }

  server.listen(config.port, () => {
    console.log(
      `[server] Krikbuzz Live listening on http://localhost:${config.port} (WS: /ws, env: ${config.nodeEnv})`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[server] Received ${signal}; shutting down...`);
    simulator.stop();
    void wsServer.close().then(() => {
      hub.close();
      server.close(() => {
        db.close();
        process.exit(0);
      });
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
