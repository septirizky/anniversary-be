import { AppError } from '../../middleware/errorHandler.js';
import { Participant } from '../../models/Participant.js';
import { sha256 } from '../invitations/invitation.service.js';

export async function requireParticipantAccess(req, _res, next) {
  try {
    const authorization = req.get('authorization') || '';
    const match = /^Participant ([A-Za-z0-9_-]{40,100})$/.exec(authorization);
    if (!match) throw new AppError(401, 'PARTICIPANT_UNAUTHORIZED', 'Participant access is required');
    const participant = await Participant.findOne({ participantAccessTokenHash: sha256(match[1]), status: 'ACTIVE' }).select('+participantAccessTokenHash');
    if (!participant) throw new AppError(401, 'PARTICIPANT_UNAUTHORIZED', 'Participant access is required');
    req.participant = participant;
    return next();
  } catch (error) { return next(error); }
}
