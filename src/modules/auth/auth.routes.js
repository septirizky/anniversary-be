import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AppError } from '../../middleware/errorHandler.js';
import { requireAuthentication } from './auth.middleware.js';
import { login, logout, getCurrentStaff } from './auth.controller.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { loginSchema } from './auth.schemas.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req, _res, next) => next(new AppError(429, 'LOGIN_RATE_LIMITED', 'Too many login attempts. Try again later.')),
});

authRouter.post('/login', loginLimiter, validateRequest(loginSchema), login);
authRouter.post('/logout', requireAuthentication, logout);
authRouter.get('/me', requireAuthentication, getCurrentStaff);

