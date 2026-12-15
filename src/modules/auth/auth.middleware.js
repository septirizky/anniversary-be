import { StaffUser } from '../../models/StaffUser.js';
import { AppError } from '../../middleware/errorHandler.js';
import { env } from '../../config/env.js';

export async function requireAuthentication(req, _res, next) {
  try {
    const userId = req.session?.userId;
    if (!userId) throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
    if (!Number.isFinite(req.session.createdAtMs) || Date.now() - req.session.createdAtMs > env.SESSION_MAX_AGE_MS) {
      await new Promise((resolve) => req.session.destroy(() => resolve()));
      throw new AppError(401, 'SESSION_EXPIRED', 'Authentication is required');
    }

    const user = await StaffUser.findOne({ _id: userId, isActive: true }).select('_id username displayName role');
    if (!user) {
      req.session.destroy(() => {});
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
    }

    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireRoles(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'));
    }
    return next();
  };
}
