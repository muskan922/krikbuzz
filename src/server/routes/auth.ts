import { Router } from 'express';
import { z } from 'zod';
import type { AuthService } from '../services/authService.js';

const signupSchema = z.object({
  email: z
    .string({ required_error: 'Email is required.' })
    .trim()
    .email('Please enter a valid email address (e.g. you@example.com).')
    .max(255, 'Email is too long.'),
  password: z
    .string({ required_error: 'Password is required.' })
    .min(6, 'Password must be at least 6 characters.')
    .max(128, 'Password is too long.'),
  name: z
    .string({ required_error: 'Name is required.' })
    .trim()
    .min(1, 'Name is required.')
    .max(100, 'Name must be 100 characters or fewer.'),
});

const loginSchema = z.object({
  email: z
    .string({ required_error: 'Email is required.' })
    .trim()
    .email('Please enter a valid email address (e.g. you@example.com).')
    .max(255, 'Email is too long.'),
  password: z
    .string({ required_error: 'Password is required.' })
    .min(1, 'Password is required.')
    .max(128, 'Password is too long.'),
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
