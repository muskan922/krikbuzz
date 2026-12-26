import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import type { Repositories } from './db/repositories/types.js';
import { apiNotFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { createAskRouter } from './routes/ask.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';
import { AskService } from './services/askService.js';
import type { AuthService } from './services/authService.js';
import type { BallSimulator } from './services/ballSimulator.js';
import { InningsSummaryService } from './services/inningsSummaryService.js';
import { LocalModerationService, type ModerationService } from './services/moderationService.js';
import { PredictionService } from './services/predictionService.js';
import { SlidingWindowRateLimiter } from './services/rateLimiter.js';
import type { LiveEventHub } from './ws/hub.js';

export interface AppDependencies {
  repos: Repositories;
  authService: AuthService;
  simulator: BallSimulator;
  predictionService?: PredictionService;
  moderationService?: ModerationService;
  askService?: AskService;
  summaryService?: InningsSummaryService;
  chatRateLimiter?: SlidingWindowRateLimiter;
  hub?: LiveEventHub;
  clientDistDir?: string;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  const predictionService =
    deps.predictionService ??
    new PredictionService(deps.repos, {
      oversPerInnings: deps.simulator.getOversPerInnings(),
    });
  const moderationService = deps.moderationService ?? new LocalModerationService();
  const chatRateLimiter =
    deps.chatRateLimiter ?? new SlidingWindowRateLimiter({ maxRequests: 5, windowMs: 10_000 });
  const askService =
    deps.askService ??
    new AskService(deps.repos, null, {
      oversPerInnings: deps.simulator.getOversPerInnings(),
    });
  const summaryService = deps.summaryService ?? new InningsSummaryService(deps.repos, null);

  app.use('/api', createHealthRouter());
  app.use('/api/auth', createAuthRouter(deps.authService));
  app.use('/api/matches', createMatchesRouter(deps));
  app.use(
    '/api/matches',
    createPredictionsRouter({ authService: deps.authService, predictionService })
  );
  app.use(
    '/api/matches',
    createChatRouter({
      repos: deps.repos,
      authService: deps.authService,
      moderationService,
      rateLimiter: chatRateLimiter,
      hub: deps.hub,
    })
  );
  app.use(
    '/api/matches',
    createAskRouter({
      repos: deps.repos,
      askService,
      summaryService,
    })
  );

  app.use('/api', apiNotFoundHandler);

  const clientDistDir = deps.clientDistDir ?? path.resolve('dist/client');
  const indexHtmlPath = path.join(clientDistDir, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(clientDistDir));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  }

  app.use(errorHandler);
  return app;
}
