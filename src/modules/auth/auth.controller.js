import { StaffUser } from '../../models/StaffUser.js';
import { AppError } from '../../middleware/errorHandler.js';
import { env } from '../../config/env.js';
import { verifyPassword, writeAudit } from './auth.service.js';

function publicStaff(user) {
  return {
    id: user._id.toString(),
    username: user.username,
    displayName: user.displayName,
    role: user.role,
  };
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

export async function login(req, res, next) {
  const username = req.body.username.toLowerCase();
  try {
    const user = await StaffUser.findOne({ username }).select('+passwordHash');
    const validPassword = await verifyPassword(req.body.password, user?.passwordHash);

    if (!user || !user.isActive || !validPassword || user.kind === 'DESK') {
      await writeAudit({
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'staffUser',
        requestId: req.id,
        metadata: { username },
      });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Username or password is incorrect');
    }

    await regenerateSession(req);
    req.session.userId = user._id.toString();
    req.session.createdAtMs = Date.now();
    await saveSession(req);

    user.lastLoginAt = new Date();
    await user.save();
    await writeAudit({ actorUserId: user._id, action: 'AUTH_LOGIN_SUCCEEDED', requestId: req.id, entityId: user._id });

    return res.status(200).json({ success: true, data: { staff: publicStaff(user) }, requestId: req.id });
  } catch (error) {
    return next(error);
  }
}

export async function logout(req, res, next) {
  try {
    const userId = req.user._id;
    await writeAudit({ actorUserId: userId, action: 'AUTH_LOGOUT', requestId: req.id, entityId: userId });
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie(env.SESSION_NAME, {
        httpOnly: true,
        secure: env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
      });
      return res.status(200).json({ success: true, data: { loggedOut: true }, requestId: req.id });
    });
  } catch (error) {
    return next(error);
  }
}

export function getCurrentStaff(req, res) {
  return res.status(200).json({ success: true, data: { staff: publicStaff(req.user) }, requestId: req.id });
}
