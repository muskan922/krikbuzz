import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import type { Repositories } from './db/repositories/types.js';
import { apiNotFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { createAuthRouter } from './routes/auth.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import type { AuthService } from './services/authService.js';
import type { BallSimulator } from './services/ballSimulator.js';

export interface AppDependencies {
  repos: Repositories;
  authService: AuthService;
  simulator: BallSimulator;
  clientDistDir?: string;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.use('/api', createHealthRouter());
  app.use('/api/auth', createAuthRouter(deps.authService));
  app.use('/api/matches', createMatchesRouter(deps));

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
