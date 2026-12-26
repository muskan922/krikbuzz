import { Router } from 'express';
import { z } from 'zod';
import type { AskResponse, InningsSummariesResponse } from '../../shared/types.js';
import type { Repositories } from '../db/repositories/types.js';
import { ApiError } from '../middleware/errorHandler.js';
import type { AskService } from '../services/askService.js';
import type { InningsSummaryService } from '../services/inningsSummaryService.js';

const matchIdSchema = z
  .string()
  .trim()
  .min(1, 'Match id is required.')
  .max(64, 'Match id is too long.')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Match id contains invalid characters.');

const askBodySchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Question cannot be empty.')
    .max(300, 'Question must be at most 300 characters.'),
});

export function createAskRouter(deps: {
  repos: Repositories;
  askService: AskService;
  summaryService: InningsSummaryService;
}): Router {
  const router = Router();

  router.post('/:id/ask', async (req, res, next) => {
    try {
      const matchId = matchIdSchema.parse(req.params.id);
      const { question } = askBodySchema.parse(req.body);
      const result: AskResponse = await deps.askService.ask(matchId, question);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/summaries', (req, res, next) => {
    try {
      const matchId = matchIdSchema.parse(req.params.id);
      if (!deps.repos.matches.findById(matchId)) {
        throw new ApiError(404, `Match "${matchId}" was not found.`);
      }
      const body: InningsSummariesResponse = {
        matchId,
        summaries: deps.summaryService.getSummaries(matchId),
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
