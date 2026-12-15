import { env } from '../config/env.js';
import { AppError } from './errorHandler.js';

const stateChangingMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function originProtection(req, _res, next) {
  if (!req.path.startsWith('/api/') || !stateChangingMethods.has(req.method)) return next();

  const origin = req.get('origin');
  if (origin !== env.CLIENT_ORIGIN) {
    return next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed'));
  }

  return next();
}
