import mongoose from 'mongoose';
import { StaffUser } from '../../models/StaffUser.js';
import { AppError } from '../../middleware/errorHandler.js';
import { hashPassword, writeAudit } from '../auth/auth.service.js';

function toPublicStaff(user) {
  return {
    id: user._id.toString(),
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export async function listStaff(req, res, next) {
  try {
    const users = await StaffUser.find({ kind: { $ne: 'DESK' } }).select('_id username displayName role isActive lastLoginAt createdAt updatedAt').sort({ username: 1 }).lean();
    return res.json({ success: true, data: { staff: users.map(toPublicStaff) }, requestId: req.id });
  } catch (error) {
    return next(error);
  }
}

export async function createStaff(req, res, next) {
  try {
    const passwordHash = await hashPassword(req.body.password);
    const user = await StaffUser.create({ ...req.body, passwordHash });
    await writeAudit({
      actorUserId: req.user._id,
      action: 'STAFF_CREATED',
      entityId: user._id,
      requestId: req.id,
      after: { username: user.username, role: user.role, isActive: user.isActive },
    });
    return res.status(201).json({ success: true, data: { staff: toPublicStaff(user) }, requestId: req.id });
  } catch (error) {
    if (error?.code === 11000) return next(new AppError(409, 'USERNAME_ALREADY_EXISTS', 'A staff account with this username already exists'));
    return next(error);
  }
}

export async function updateStaff(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw new AppError(400, 'VALIDATION_ERROR', 'Staff ID is invalid');
    const user = await StaffUser.findOne({ _id: req.params.id, kind: { $ne: 'DESK' } });
    if (!user) throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff account was not found');

    const changes = req.body;
    const nextRole = changes.role ?? user.role;
    const nextActive = changes.isActive ?? user.isActive;
    const affectsAdminAccess = user.role === 'ADMIN' && user.isActive && (nextRole !== 'ADMIN' || !nextActive);

    if (affectsAdminAccess) {
      if (user._id.equals(req.user._id)) throw new AppError(409, 'CANNOT_CHANGE_OWN_ADMIN_ACCESS', 'An administrator cannot remove their own active admin access');
      const activeAdminCount = await StaffUser.countDocuments({ role: 'ADMIN', isActive: true });
      if (activeAdminCount <= 1) throw new AppError(409, 'LAST_ACTIVE_ADMIN', 'At least one active administrator must remain');
    }

    const before = { role: user.role, isActive: user.isActive };
    user.role = nextRole;
    user.isActive = nextActive;
    await user.save();

    await writeAudit({
      actorUserId: req.user._id,
      action: 'STAFF_ACCESS_UPDATED',
      entityId: user._id,
      requestId: req.id,
      before,
      after: { role: user.role, isActive: user.isActive },
    });
    return res.json({ success: true, data: { staff: toPublicStaff(user) }, requestId: req.id });
  } catch (error) {
    return next(error);
  }
}
