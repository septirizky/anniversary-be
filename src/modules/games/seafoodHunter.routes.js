import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireParticipantAccess } from '../participants/participantAccess.middleware.js';
import { requirePermission, staffPermissions } from '../staff/staff.routes.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { catchEventSchema, closeSessionSchema, gameSessionIdSchema } from './seafoodHunter.schemas.js';
import { operatorClose, operatorOpen, operatorResults, operatorState, participantCatch, participantCurrentGame, participantGameInfo, participantGameSession, participantGameSessionStatus, participantJoinGame, publicGameConfig } from './seafoodHunter.controller.js';

// Per guest, not per IP: guests at the venue share one Wi-Fi IP.
const catchRateLimit = rateLimit({ windowMs: 60_000, limit: 180, keyGenerator: (req) => String(req.participant._id), standardHeaders: 'draft-8', legacyHeaders: false });
export const seafoodHunterPublicRouter = Router();
seafoodHunterPublicRouter.get('/', publicGameConfig);
seafoodHunterPublicRouter.get('/participant', requireParticipantAccess, participantGameInfo);
seafoodHunterPublicRouter.post('/sessions', requireParticipantAccess, participantJoinGame);
seafoodHunterPublicRouter.get('/sessions/current', requireParticipantAccess, participantCurrentGame);
seafoodHunterPublicRouter.get('/sessions/:id/status', requireParticipantAccess, validateRequest(gameSessionIdSchema, 'params'), participantGameSessionStatus);
seafoodHunterPublicRouter.get('/sessions/:id', requireParticipantAccess, validateRequest(gameSessionIdSchema, 'params'), participantGameSession);
seafoodHunterPublicRouter.post('/sessions/:id/events', requireParticipantAccess, catchRateLimit, validateRequest(gameSessionIdSchema, 'params'), validateRequest(catchEventSchema), participantCatch);

export const seafoodHunterOperatorRouter = Router();
seafoodHunterOperatorRouter.use(requirePermission(staffPermissions.GAMES_OPERATE));
seafoodHunterOperatorRouter.get('/session', operatorState);
seafoodHunterOperatorRouter.post('/session/open', operatorOpen);
seafoodHunterOperatorRouter.post('/session/:id/close', validateRequest(closeSessionSchema, 'params'), operatorClose);
seafoodHunterOperatorRouter.get('/session/:id/results', validateRequest(closeSessionSchema, 'params'), operatorResults);
