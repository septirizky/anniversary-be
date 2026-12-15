import { Router } from 'express';
import { z } from 'zod';
import { requireAuthentication } from '../auth/auth.middleware.js';
import { requirePermission, staffPermissions } from '../staff/staff.routes.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { getStageView, setStageView } from './stage.service.js';

const updateSchema = z.object({ activeView: z.enum(['WELCOME', 'QUIZ', 'LEADERBOARD', 'LUCKY_DRAW']) });
export const stageControlRouter = Router();
stageControlRouter.use(requireAuthentication, requirePermission(staffPermissions.STAGE_OPERATE));
stageControlRouter.get('/experience', async (req, res, next) => {
  try { return res.json({ success: true, data: await getStageView(), requestId: req.id }); }
  catch (error) { return next(error); }
});
stageControlRouter.patch('/experience', validateRequest(updateSchema), async (req, res, next) => {
  try { return res.json({ success: true, data: await setStageView(req.body.activeView, req.user, req.id), requestId: req.id }); }
  catch (error) { return next(error); }
});
