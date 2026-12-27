import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AuthError } from '../services/authService.js';
import { MatchNotFoundError } from '../services/ballSimulator.js';

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function apiNotFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    res.status(err.statusCode).json(
      err.details !== undefined ? { error: err.message, details: err.details } : { error: err.message }
    );
    return;
  }

  if (err instanceof AuthError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  if (err instanceof MatchNotFoundError) {
    res.status(404).json({ error: err.message });
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    const firstMessage = details[0]?.message;
    const summary =
      details.length === 1 && firstMessage
        ? details[0].path
          ? `${details[0].path}: ${firstMessage}`
          : firstMessage
        : details.length > 1
          ? details.map((d) => (d.path ? `${d.path}: ${d.message}` : d.message)).join(' · ')
          : 'Validation failed.';
    res.status(400).json({
      error: summary,
      details,
    });
    return;
  }

  if (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: unknown }).type === 'entity.parse.failed'
  ) {
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }

  console.error('[server] Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error.' });
}
