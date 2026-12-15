import { AppError } from '../../middleware/errorHandler.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requirePermission, staffPermissions } from '../staff/staff.routes.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { createInvitationSchema, invitationBatchSchema, invitationIdSchema, publicTokenSchema, rsvpSchema, updateInvitationSchema } from './invitation.schemas.js';
import { createInvitationBatchHandler, createInvitationHandler, exportInvitations, getAdminInvitation, getInvitation, listInvitations, revokeInvitationHandler, rotateInvitationLink, rsvp, updateInvitation } from './invitation.controller.js';

// Per IP. Guests at the venue share one Wi-Fi IP, so the limit is generous; short codes
// (31^8 combinations) still cannot be guessed at this rate.
const publicLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Terlalu banyak permintaan. Coba lagi beberapa menit lagi.')),
});
export const invitationAdminRouter = Router();
invitationAdminRouter.use(requirePermission(staffPermissions.INVITATIONS_MANAGE));
invitationAdminRouter.get('/', listInvitations);
invitationAdminRouter.get('/export.xlsx', exportInvitations);
invitationAdminRouter.post('/import', validateRequest(invitationBatchSchema), createInvitationBatchHandler);
invitationAdminRouter.get('/:id', validateRequest(invitationIdSchema, 'params'), getAdminInvitation);
invitationAdminRouter.post('/', validateRequest(createInvitationSchema), createInvitationHandler);
invitationAdminRouter.patch('/:id', validateRequest(invitationIdSchema, 'params'), validateRequest(updateInvitationSchema), updateInvitation);
invitationAdminRouter.post('/:id/rotate-link', validateRequest(invitationIdSchema, 'params'), rotateInvitationLink);
invitationAdminRouter.post('/:id/revoke', validateRequest(invitationIdSchema, 'params'), revokeInvitationHandler);

export const invitationPublicRouter = Router();
invitationPublicRouter.use(publicLimit);
invitationPublicRouter.get('/:token', validateRequest(publicTokenSchema, 'params'), getInvitation);
invitationPublicRouter.post('/:token/rsvp', validateRequest(publicTokenSchema, 'params'), validateRequest(rsvpSchema), rsvp);
