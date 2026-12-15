import { Router } from 'express';
import { requireRoles } from '../auth/auth.middleware.js';
import { requirePermission, staffPermissions } from '../staff/staff.routes.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { checkInConfirmSchema, checkInDashboardSchema, checkInScanSchema, manualCheckInSchema, manualSearchSchema } from './checkin.schemas.js';
import { checkinDashboard, checkinStats, confirmManualTicket, confirmQrTicket, findParticipants, rejectParticipantIdScan, scanTicket } from './checkin.controller.js';

export const checkinRouter = Router();
checkinRouter.use(requirePermission(staffPermissions.CHECKIN_PROCESS));
checkinRouter.post('/scan', rejectParticipantIdScan, validateRequest(checkInScanSchema), scanTicket);
checkinRouter.post('/confirm', validateRequest(checkInConfirmSchema), confirmQrTicket);
checkinRouter.get('/search', validateRequest(manualSearchSchema, 'query'), findParticipants);
checkinRouter.get('/stats', checkinStats);
checkinRouter.post('/manual', validateRequest(manualCheckInSchema), confirmManualTicket);
checkinRouter.get('/admin/dashboard', requireRoles('ADMIN'), validateRequest(checkInDashboardSchema, 'query'), checkinDashboard);
