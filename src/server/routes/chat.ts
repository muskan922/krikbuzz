import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { ChatEvent, ChatHistoryResponse } from '../../shared/types.js';
import type { Repositories } from '../db/repositories/types.js';
import { createRequireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { ApiError } from '../middleware/errorHandler.js';
import type { AuthService } from '../services/authService.js';
import type { ModerationService } from '../services/moderationService.js';
import type { SlidingWindowRateLimiter } from '../services/rateLimiter.js';
import type { LiveEventHub } from '../ws/hub.js';

export const CHAT_MAX_LENGTH = 280;
export const CHAT_DEFAULT_LIMIT = 50;
export const CHAT_MAX_LIMIT = 100;

const matchIdSchema = z
  .string()
  .trim()
  .min(1, 'Match id is required.')
  .max(64, 'Match id is too long.')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Match id contains invalid characters.');

const chatBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty.')
    .max(CHAT_MAX_LENGTH, `Message must be at most ${CHAT_MAX_LENGTH} characters.`),
});

const limitSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'Query parameter "limit" must be a positive integer.')
  .transform((value) => Number.parseInt(value, 10))
  .refine((value) => value >= 1 && value <= CHAT_MAX_LIMIT, {
    message: `Query parameter "limit" must be between 1 and ${CHAT_MAX_LIMIT}.`,
  });

export function createChatRouter(deps: {
  repos: Repositories;
  authService: AuthService;
  moderationService: ModerationService;
  rateLimiter: SlidingWindowRateLimiter;
  hub?: LiveEventHub;
}): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.authService);

  router.get('/:id/chat', (req, res, next) => {
    try {
      const matchId = matchIdSchema.parse(req.params.id);
      const match = deps.repos.matches.findById(matchId);
      if (!match) {
        throw new ApiError(404, `Match "${matchId}" was not found.`);
      }

      let limit = CHAT_DEFAULT_LIMIT;
      if (req.query.limit !== undefined) {
        if (typeof req.query.limit !== 'string') {
          throw new ApiError(400, 'Query parameter "limit" must be a single integer.');
        }
        limit = limitSchema.parse(req.query.limit);
      }

      const rows = deps.repos.chat.findRecent(matchId, limit);
      const body: ChatHistoryResponse = {
        messages: rows.map((row) => ({
          id: row.id,
          matchId: row.matchId,
          user: { id: row.userId, name: row.userName },
          text: row.text,
          createdAt: row.createdAt,
        })),
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/chat', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const matchId = matchIdSchema.parse(req.params.id);
      if (!req.user) {
        throw new ApiError(401, 'Authentication required.');
      }

      const match = deps.repos.matches.findById(matchId);
      if (!match) {
        throw new ApiError(404, `Match "${matchId}" was not found.`);
      }

      const { text } = chatBodySchema.parse(req.body);

      const rateLimit = deps.rateLimiter.consume(req.user.sub);
      if (!rateLimit.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(rateLimit.retryAfterMs / 1000)));
        res.status(429).json({
          error: 'Rate limit exceeded. Maximum 5 chat messages per 10 seconds.',
          retryAfterMs: rateLimit.retryAfterMs,
        });
        return;
      }

      const moderation = await deps.moderationService.check(text);
      if (!moderation.allowed) {
        res.status(422).json({
          error: 'Message blocked by moderation.',
          reason: moderation.reason ?? 'Message violates community guidelines.',
        });
        return;
      }

      const record = deps.repos.chat.create({
        id: crypto.randomUUID(),
        matchId,
        userId: req.user.sub,
        userName: req.user.name,
        text,
        createdAt: new Date().toISOString(),
      });

      const chatEvent: ChatEvent = {
        type: 'chat',
        id: record.id,
        matchId: record.matchId,
        user: {
          id: record.userId,
          name: record.userName,
        },
        text: record.text,
        createdAt: record.createdAt,
      };

      deps.hub?.publishEvent(matchId, chatEvent);
      res.status(201).json(chatEvent);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
