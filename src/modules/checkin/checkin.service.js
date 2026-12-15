import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { AppError } from '../../middleware/errorHandler.js';
import { AuditLog } from '../../models/AuditLog.js';
import { CheckIn } from '../../models/CheckIn.js';
import { Character } from '../../models/Character.js';
import { Invitation } from '../../models/Invitation.js';
import { Participant } from '../../models/Participant.js';
import { Photo } from '../../models/Photo.js';
import { logger } from '../../shared/logger.js';
import { publishCheckinUpdate } from '../../sockets/index.js';
import { getPhotoUrl } from '../photos/photo.service.js';
import { sha256 } from '../invitations/invitation.service.js';

const fingerprint = (value) => createHash('sha256').update(value).digest('hex');
const escapedRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function responseBase(result, participant, checkedInAt = null) {
  return {
    outcome: result,
    participant: participant ? {
      participantCode: participant.participantCode,
      fullName: participant.fullName,
      character: participant.characterId ? { name: participant.characterId.name, category: participant.characterId.category } : null,
    } : null,
    checkedInAt: checkedInAt || participant?.checkIn?.checkedInAt || null,
  };
}

async function participantSummary(participantId, { session } = {}) {
  if (!participantId) return null;
  let query = Participant.findById(participantId).select('participantCode fullName characterId checkIn status invitationId')
    .populate('characterId', 'name category');
  if (session) query = query.session(session);
  return query.lean();
}

async function addAudit({ operatorId, participantId, action, result, source, requestId }) {
  await AuditLog.create({
    actorUserId: operatorId,
    action,
    entityType: participantId ? 'participant' : 'checkin',
    entityId: participantId || undefined,
    requestId,
    metadata: { result, source },
  });
}

export async function inspectTicket(token, operator, requestId) {
  const ticketTokenHash = sha256(token);
  const participant = await Participant.findOne({ ticketTokenHash }).select('+ticketTokenHash participantCode fullName characterId checkIn status invitationId')
    .populate('characterId', 'name category').lean();

  if (!participant) {
    await addAudit({ operatorId: operator._id, action: 'CHECKIN_QR_INVALID', result: 'INVALID', source: 'QR_SCAN', requestId });
    await CheckIn.create({ operatorId: operator._id, result: 'INVALID', source: 'QR_SCAN', requestId, idempotencyKey: `preview:${requestId}`, requestFingerprint: fingerprint(token) });
    return { outcome: 'INVALID_TICKET', message: 'Undangan tidak ditemukan atau QR tidak valid.', participant: null, checkedInAt: null };
  }

  const invitation = await Invitation.findById(participant.invitationId).select('status').lean();
  let outcome = 'READY';
  let message = 'Undangan valid. Konfirmasikan check-in undangan.';
  if (participant.status === 'CANCELLED') {
    outcome = 'PARTICIPANT_CANCELLED';
    message = 'Undangan ini sudah dibatalkan.';
  } else if (invitation?.status !== 'ATTENDING') {
    outcome = 'RSVP_NOT_ATTENDING';
    message = 'RSVP undangan ini tidak berstatus hadir.';
  } else if (participant.checkIn?.status === 'CHECKED_IN') {
    outcome = 'ALREADY_CHECKED_IN';
    message = 'Undangan ini sudah pernah digunakan untuk check-in.';
  }

  await addAudit({ operatorId: operator._id, participantId: participant._id, action: `CHECKIN_QR_${outcome}`, result: outcome, source: 'QR_SCAN', requestId });
  return { ...responseBase(outcome, participant), message };
}

async function existingIdempotentResult(operatorId, idempotencyKey, requestFingerprint) {
  const existing = await CheckIn.findOne({ operatorId, idempotencyKey }).select('+requestFingerprint').lean();
  if (!existing) return null;
  if (existing.requestFingerprint !== requestFingerprint) {
    throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'Kunci permintaan ini sudah digunakan untuk permintaan lain.');
  }
  const participant = await participantSummary(existing.participantId);
  return { ...responseBase(existing.result, participant, existing.checkedInAt), replayed: true };
}

async function executeCheckin({ operator, requestId, idempotencyKey, requestFingerprint, source, resolveParticipant }) {
  const previous = await existingIdempotentResult(operator._id, idempotencyKey, requestFingerprint);
  if (previous) return previous;

  const session = await mongoose.startSession();
  let committed;
  try {
    await session.withTransaction(async () => {
      const participant = await resolveParticipant(session);
      let result = 'SUCCESS';
      let checkedInAt = new Date();

      if (!participant) {
        result = 'INVALID';
        checkedInAt = null;
      } else if (participant.status === 'CANCELLED') {
        result = 'CANCELLED';
        checkedInAt = null;
      } else {
        const invitation = await Invitation.findById(participant.invitationId).select('status').session(session).lean();
        if (invitation?.status !== 'ATTENDING') {
          result = 'RSVP_NOT_ATTENDING';
          checkedInAt = null;
        } else if (participant.checkIn?.status === 'CHECKED_IN') {
          result = 'ALREADY_CHECKED_IN';
          checkedInAt = null;
        } else {
          const updated = await Participant.findOneAndUpdate(
            { _id: participant._id, status: 'ACTIVE', 'checkIn.status': 'NOT_CHECKED_IN' },
            { $set: { 'checkIn.status': 'CHECKED_IN', 'checkIn.checkedInAt': checkedInAt, 'checkIn.checkedInBy': operator._id } },
            { returnDocument: 'after', session },
          );
          if (!updated) {
            const latest = await Participant.findById(participant._id).session(session).lean();
            result = latest?.checkIn?.status === 'CHECKED_IN' ? 'ALREADY_CHECKED_IN' : latest?.status === 'CANCELLED' ? 'CANCELLED' : 'INVALID';
            checkedInAt = null;
          }
        }
      }

      const [record] = await CheckIn.create([{
        participantId: participant?._id || null,
        operatorId: operator._id,
        result,
        checkedInAt: result === 'SUCCESS' ? checkedInAt : null,
        source,
        requestId,
        idempotencyKey,
        requestFingerprint,
      }], { session });
      await AuditLog.create([{
        actorUserId: operator._id,
        action: `CHECKIN_${source}_${result}`,
        entityType: participant?._id ? 'participant' : 'checkin',
        entityId: participant?._id || undefined,
        requestId,
        metadata: { result, source, checkInId: record._id },
      }], { session });
      committed = { result, participantId: participant?._id || null, checkedInAt: result === 'SUCCESS' ? checkedInAt : null, checkInId: record._id };
    });
  } catch (error) {
    if (error?.code === 11000) {
      const replay = await existingIdempotentResult(operator._id, idempotencyKey, requestFingerprint);
      if (replay) return replay;
    }
    logger.error({ requestId, source, errorName: error.name }, 'Check-in transaction failed');
    throw error;
  } finally {
    await session.endSession();
  }

  if (committed.result === 'SUCCESS') {
    publishCheckinUpdate({ participantId: String(committed.participantId), checkedInAt: committed.checkedInAt, operatorId: String(operator._id), source });
  }
  const participant = await participantSummary(committed.participantId);
  return { ...responseBase(committed.result, participant, committed.checkedInAt), replayed: false };
}

export async function confirmQrCheckin({ token, operator, requestId, idempotencyKey }) {
  const ticketTokenHash = sha256(token);
  const outcome = await executeCheckin({
    operator,
    requestId,
    idempotencyKey,
    requestFingerprint: fingerprint(`QR_SCAN:${ticketTokenHash}`),
    source: 'QR_SCAN',
    resolveParticipant: (session) => Participant.findOne({ ticketTokenHash }).select('+ticketTokenHash participantCode fullName characterId status checkIn invitationId').session(session),
  });
  return attachPhotoUrl(outcome, requestId);
}

export async function confirmManualCheckin({ participantId, operator, requestId, idempotencyKey }) {
  const outcome = await executeCheckin({
    operator,
    requestId,
    idempotencyKey,
    requestFingerprint: fingerprint(`MANUAL_SEARCH:${participantId}`),
    source: 'MANUAL_SEARCH',
    resolveParticipant: (session) => Participant.findById(participantId).select('participantCode fullName characterId status checkIn invitationId').session(session),
  });
  return attachPhotoUrl(outcome, requestId);
}

async function attachPhotoUrl(outcome, requestId) {
  if (!outcome.participant || !['SUCCESS', 'ALREADY_CHECKED_IN'].includes(outcome.outcome)) return outcome;
  try {
    const participant = await Participant.findOne({ participantCode: outcome.participant.participantCode }).select('_id');
    if (!participant) return outcome;
    const photo = await Photo.findOne({ participantId: participant._id, status: 'ACTIVE' }).select('+bucket +objectKey +thumbnailObjectKey');
    if (photo) outcome.participant.photoUrl = await getPhotoUrl(photo);
  } catch (error) {
    logger.warn({ requestId, errorName: error.name }, 'Participant photo omitted from check-in result');
  }
  return outcome;
}

export async function searchParticipants(query) {
  const expression = new RegExp(escapedRegex(query), 'i');
  const participants = await Participant.find({ status: 'ACTIVE', $or: [{ fullName: expression }, { participantCode: expression }] })
    .select('participantCode fullName characterId checkIn invitationId status')
    .populate('characterId', 'name category')
    .sort({ fullName: 1 }).limit(20).lean();
  const attendingInvitations = new Set((await Invitation.find({ _id: { $in: participants.map((item) => item.invitationId) }, status: 'ATTENDING' }).distinct('_id')).map(String));
  const eligible = [];
  for (const participant of participants) {
    if (!attendingInvitations.has(String(participant.invitationId))) continue;
    eligible.push({
      id: String(participant._id),
      participantCode: participant.participantCode,
      fullName: participant.fullName,
      character: participant.characterId ? { name: participant.characterId.name, category: participant.characterId.category } : null,
      checkInStatus: participant.checkIn?.status || 'NOT_CHECKED_IN',
      checkedInAt: participant.checkIn?.checkedInAt || null,
    });
  }
  return eligible;
}

export async function getCheckinStats() {
  const attendingInvitationIds = await Invitation.find({ status: 'ATTENDING' }).distinct('_id');
  const activeBase = { status: 'ACTIVE', invitationId: { $in: attendingInvitationIds } };
  const [invitedCount, attendingCount, checkedInCount] = await Promise.all([
    Invitation.countDocuments({ status: { $ne: 'REVOKED' } }),
    Participant.countDocuments(activeBase),
    Participant.countDocuments({ ...activeBase, 'checkIn.status': 'CHECKED_IN' }),
  ]);
  return {
    invitedCount,
    attendingCount,
    checkedInCount,
    notCheckedInCount: Math.max(0, attendingCount - checkedInCount),
    attendancePercentage: attendingCount ? Math.round((checkedInCount / attendingCount) * 1000) / 10 : 0,
  };
}

export async function getCheckinDashboard({ page, limit, search, status }) {
  const stats = await getCheckinStats();
  const attendingInvitationIds = await Invitation.find({ status: 'ATTENDING' }).distinct('_id');
  const activeBase = { status: 'ACTIVE', invitationId: { $in: attendingInvitationIds } };
  const filter = { ...activeBase };
  if (status === 'CHECKED_IN') filter['checkIn.status'] = 'CHECKED_IN';
  if (status === 'NOT_CHECKED_IN') filter['checkIn.status'] = 'NOT_CHECKED_IN';
  if (search) {
    const expression = new RegExp(escapedRegex(search), 'i');
    filter.$or = [{ fullName: expression }, { participantCode: expression }];
  }
  const [items, total] = await Promise.all([
    Participant.find(filter).select('participantCode fullName characterId checkIn').populate('characterId', 'name category').sort({ 'checkIn.checkedInAt': -1, fullName: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    Participant.countDocuments(filter),
  ]);
  return {
    stats,
    participants: items.map((participant) => ({
      id: String(participant._id),
      participantCode: participant.participantCode,
      fullName: participant.fullName,
      character: participant.characterId ? { name: participant.characterId.name, category: participant.characterId.category } : null,
      checkInStatus: participant.checkIn?.status || 'NOT_CHECKED_IN',
      checkedInAt: participant.checkIn?.checkedInAt || null,
    })),
    page,
    limit,
    total,
  };
}
