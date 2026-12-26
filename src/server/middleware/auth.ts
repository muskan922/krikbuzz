import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../../shared/types.js';
import type { AuthService, TokenPayload } from '../services/authService.js';
import { ApiError } from './errorHandler.js';

export interface AuthenticatedRequest extends Request {
  user?: TokenPayload;
}

export function createRequireAuth(authService: AuthService) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next(new ApiError(401, 'Authentication required.'));
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      next(new ApiError(401, 'Authentication required.'));
      return;
    }

    try {
      req.user = authService.verifyToken(token);
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(role: UserRole) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new ApiError(401, 'Authentication required.'));
      return;
    }
    if (req.user.role !== role) {
      next(new ApiError(403, `Forbidden: ${role} role required.`));
      return;
    }
    next();
  };
}
