import { Router } from 'express';
import { requireRoles } from '../auth/auth.middleware.js';
import { PERMISSIONS, hasPermission } from '../auth/permissions.js';
import { AppError } from '../../middleware/errorHandler.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { createStaffSchema, staffIdSchema, updateStaffSchema } from './staff.schemas.js';
import { createStaff, listStaff, updateStaff } from './staff.controller.js';

export const adminUsersRouter = Router();

adminUsersRouter.use(requireRoles('ADMIN'));
adminUsersRouter.get('/', listStaff);
adminUsersRouter.post('/', validateRequest(createStaffSchema), createStaff);
adminUsersRouter.patch('/:id', validateRequest(staffIdSchema, 'params'), validateRequest(updateStaffSchema), updateStaff);

export function requirePermission(permission) {
  return (req, _res, next) => {
    if (!hasPermission(req.user?.role, permission)) {
      return next(new AppError(req.user ? 403 : 401, req.user ? 'FORBIDDEN' : 'UNAUTHORIZED', req.user ? 'You do not have permission to perform this action' : 'Authentication is required'));
    }
    return next();
  };
}

export const staffPermissions = PERMISSIONS;
