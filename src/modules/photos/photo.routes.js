import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireRoles } from '../auth/auth.middleware.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { participantCharacterSchema, participantIdSchema } from '../participants/participant.schemas.js';
import { requireParticipantAccess } from '../participants/participantAccess.middleware.js';
import { selectOwnCharacter } from '../participants/participant.controller.js';
import { parsePhotoUpload } from './photo.upload.js';
import { getAdminParticipantPhoto, getOwnPhoto, getOwnProfile, removeOwnPhoto, uploadOwnPhoto } from './photo.controller.js';

// Per guest, not per IP: guests at the venue share one Wi-Fi IP.
const photoUploadLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, keyGenerator: (req) => String(req.participant._id), standardHeaders: 'draft-8', legacyHeaders: false });
export const participantPhotoRouter = Router();
participantPhotoRouter.use(requireParticipantAccess);
participantPhotoRouter.get('/', getOwnProfile);
participantPhotoRouter.put('/character', validateRequest(participantCharacterSchema), selectOwnCharacter);
participantPhotoRouter.get('/photo', getOwnPhoto);
participantPhotoRouter.post('/photo', photoUploadLimit, parsePhotoUpload, uploadOwnPhoto);
participantPhotoRouter.delete('/photo', removeOwnPhoto);

export const adminParticipantPhotoRouter = Router();
adminParticipantPhotoRouter.get('/:id/photo', requireRoles('ADMIN'), validateRequest(participantIdSchema, 'params'), getAdminParticipantPhoto);
