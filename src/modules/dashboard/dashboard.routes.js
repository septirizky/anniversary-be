import { Router } from 'express';
import { requireAuthentication, requireRoles } from '../auth/auth.middleware.js';
import { getAdminOverview } from './dashboard.service.js';

export const adminDashboardRouter = Router();
adminDashboardRouter.use(requireAuthentication, requireRoles('ADMIN'));
adminDashboardRouter.get('/overview', async (req, res, next) => {
  try {
    return res.json({ success: true, data: await getAdminOverview(), requestId: req.id });
  } catch (error) { return next(error); }
});
