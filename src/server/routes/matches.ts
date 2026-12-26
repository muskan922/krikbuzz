import { Router } from 'express';
import { z } from 'zod';
import type { BallsResponse, MatchesResponse } from '../../shared/types.js';
import type { Repositories } from '../db/repositories/types.js';
import { createRequireAuth, requireRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/errorHandler.js';
import type { AuthService } from '../services/authService.js';
import type { BallSimulator } from '../services/ballSimulator.js';
import { toBallEvent } from '../services/scoring.js';

const matchIdSchema = z
  .string()
  .trim()
  .min(1, 'Match id is required.')
  .max(64, 'Match id is too long.')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Match id contains invalid characters.');

const sinceSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'Query parameter "since" must be a non-negative integer.')
  .transform((value) => Number.parseInt(value, 10))
  .refine((value) => Number.isSafeInteger(value) && value >= 0, {
    message: 'Query parameter "since" must be a non-negative safe integer.',
  });

export function createMatchesRouter(deps: {
  repos: Repositories;
  authService: AuthService;
  simulator: BallSimulator;
}): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.authService);
  const requireAdmin = requireRole('admin');

  router.get('/', (_req, res) => {
    const matches = deps.repos.matches.listAll().map((match) => deps.simulator.getMatchSummary(match));
    const body: MatchesResponse = { matches };
    res.json(body);
  });

  router.get('/:id/balls', (req, res, next) => {
    try {
      const matchId = matchIdSchema.parse(req.params.id);
      const match = deps.repos.matches.findById(matchId);
      if (!match) {
        throw new ApiError(404, `Match "${matchId}" was not found.`);
      }

      let sinceSeq = 0;
      if (req.query.since !== undefined) {
        if (typeof req.query.since !== 'string') {
          throw new ApiError(400, 'Query parameter "since" must be a single non-negative integer.');
        }
        sinceSeq = sinceSchema.parse(req.query.since);
      }

      const records = deps.repos.balls.findSince(matchId, sinceSeq);
      const body: BallsResponse = { balls: records.map(toBallEvent) };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/simulate', requireAuth, requireAdmin, (req, res, next) => {
    try {
      const matchId = matchIdSchema.parse(req.params.id);
      const ball = deps.simulator.simulateNextBall(matchId);
      res.status(201).json(ball);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
