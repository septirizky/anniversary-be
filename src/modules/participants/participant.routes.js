import { Router } from 'express';
import { requirePermission, staffPermissions } from '../staff/staff.routes.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { participantIdSchema } from './participant.schemas.js';
import { exportParticipants, getParticipant, listParticipants, ticketDetails } from '../invitations/invitation.controller.js';

export const participantAdminRouter = Router();
participantAdminRouter.use(requirePermission(staffPermissions.PARTICIPANTS_VIEW));
participantAdminRouter.get('/', listParticipants);
participantAdminRouter.get('/export.xlsx', exportParticipants);
participantAdminRouter.get('/:id', validateRequest(participantIdSchema, 'params'), getParticipant);
export const ticketPublicRouter = Router();
ticketPublicRouter.get('/:token', ticketDetails);

