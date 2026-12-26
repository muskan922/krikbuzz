import { Router } from 'express';
import { z } from 'zod';
import type { AuthService } from '../services/authService.js';

const signupSchema = z.object({
  email: z.string().trim().email('Valid email is required.').max(255),
  password: z.string().min(6, 'Password must be at least 6 characters.').max(128),
  name: z.string().trim().min(1, 'Name is required.').max(100),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required.').max(255),
  password: z.string().min(1, 'Password is required.').max(128),
});

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();

  router.post('/signup', async (req, res, next) => {
    try {
      const payload = signupSchema.parse(req.body);
      const result = await authService.signup(payload);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const payload = loginSchema.parse(req.body);
      const result = await authService.login(payload);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
