import { Router } from 'express';
import { z } from 'zod';
import {
  PREDICTION_BUCKETS,
  type LeaderboardResponse,
  type PredictionsMeResponse,
} from '../../shared/types.js';
import { createRequireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { ApiError } from '../middleware/errorHandler.js';
import type { AuthService } from '../services/authService.js';
import type { PredictionService } from '../services/predictionService.js';

const matchIdSchema = z
  .string()
  .trim()
  .min(1, 'Match id is required.')
  .max(64, 'Match id is too long.')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Match id contains invalid characters.');

const predictionSchema = z.object({
  innings: z.number().int('Innings must be an integer.').min(1, 'Innings must be at least 1.'),
  over: z.number().int('Over must be an integer.').min(0, 'Over must be 0 or greater.'),
  bucket: z.enum(PREDICTION_BUCKETS, {
    errorMap: () => ({ message: 'Bucket must be one of: "0-5", "6-10", "11+".' }),
  }),
});

export function createPredictionsRouter(deps: {
  authService: AuthService;
  predictionService: PredictionService;
}): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.authService);

  router.post('/:id/predictions', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const matchId = matchIdSchema.parse(req.params.id);
      const body = predictionSchema.parse(req.body);
      if (!req.user) {
        throw new ApiError(401, 'Authentication required.');
      }

      const prediction = deps.predictionService.submitPrediction({
        matchId,
        userId: req.user.sub,
        innings: body.innings,
        over: body.over,
        bucket: body.bucket,
      });

      res.status(201).json(prediction);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/predictions/me', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const matchId = matchIdSchema.parse(req.params.id);
      if (!req.user) {
        throw new ApiError(401, 'Authentication required.');
      }

      const payload: PredictionsMeResponse = deps.predictionService.getUserPredictions(
        matchId,
        req.user.sub
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/leaderboard', (req, res, next) => {
    try {
      const matchId = matchIdSchema.parse(req.params.id);
      const leaderboard = deps.predictionService.getLeaderboard(matchId);
      const payload: LeaderboardResponse = { matchId, leaderboard };
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
