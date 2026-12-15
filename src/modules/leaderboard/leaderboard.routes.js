import { Router } from 'express';
import { z } from 'zod';
import { requireAuthentication, requireRoles } from '../auth/auth.middleware.js';
import { requireParticipantAccess } from '../participants/participantAccess.middleware.js';
import { requirePermission, staffPermissions } from '../staff/staff.routes.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { getLeaderboard, getParticipantLeaderboard, leaderboardSnapshot, leaderboardStats, recalculateLeaderboard } from './leaderboard.service.js';
import { AppError } from '../../middleware/errorHandler.js';
import { AuditLog } from '../../models/AuditLog.js';

const participantIdSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
const listSchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50), search: z.string().trim().max(120).default('') });
export const leaderboardRouter = Router();

leaderboardRouter.get('/stage/top10', requireAuthentication, requirePermission(staffPermissions.STAGE_OPERATE), async (_req, res) => res.json({ success: true, data: await leaderboardSnapshot() }));
leaderboardRouter.get('/rankings', requireAuthentication, requireRoles('ADMIN'), validateRequest(listSchema, 'query'), async (req, res) => res.json({ success: true, data: await getLeaderboard(req.validatedQuery) }));
leaderboardRouter.get('/stats', requireAuthentication, requireRoles('ADMIN'), async (_req, res) => res.json({ success: true, data: await leaderboardStats() }));
leaderboardRouter.get('/participants/:id', requireAuthentication, requireRoles('ADMIN'), validateRequest(participantIdSchema, 'params'), async (req, res) => {
  const data = await getParticipantLeaderboard(req.params.id);
  if (!data.participant) throw new AppError(404, 'LEADERBOARD_PARTICIPANT_NOT_FOUND', 'Peserta belum memiliki hasil yang memenuhi syarat.');
  return res.json({ success: true, data });
});
leaderboardRouter.get('/me', requireParticipantAccess, async (req, res) => res.json({ success: true, data: await getParticipantLeaderboard(req.participant._id, { includeSources: false }) }));
leaderboardRouter.post('/recalculate', requireAuthentication, requireRoles('ADMIN'), async (req, res) => {
  const data = await recalculateLeaderboard();
  await AuditLog.create({ actorUserId: req.user._id, action: 'LEADERBOARD_RECALCULATED', entityType: 'leaderboard', requestId: req.id, metadata: { rankedParticipantCount: data.ranked.length, version: data.version } });
  return res.json({ success: true, data: { version: data.version, generatedAt: data.generatedAt, rankedParticipantCount: data.ranked.length }, requestId: req.id });
});
