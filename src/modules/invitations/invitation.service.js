import { createHash, randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/errorHandler.js';
import { Invitation } from '../../models/Invitation.js';
import { Participant } from '../../models/Participant.js';
import { Character } from '../../models/Character.js';
import { AuditLog } from '../../models/AuditLog.js';
import { decryptInvitationToken, encryptInvitationToken } from './invitationLinkVault.js';

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');
export function createOpaqueToken(bytes = 32) { return randomBytes(bytes).toString('base64url'); }
export function invitationPublicUrl(token) { return `${env.PUBLIC_APP_URL.replace(/\/$/, '')}/invite/${token}`; }
export function invitationShortUrl(code) { return `${env.PUBLIC_APP_URL.replace(/\/$/, '')}/i/${code}`; }

// ---- Short links: an 8-character random code, e.g. /i/k7m2q9xa ----
// 31-letter alphabet without look-alikes (0/o, 1/l/i): 31^8 ≈ 850 billion codes, and the
// public invitation endpoints are rate limited, so codes cannot be guessed.
const SHORT_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function createShortCode(length = 8) {
  const bytes = randomBytes(length);
  return Array.from(bytes, (byte) => SHORT_ALPHABET[byte % SHORT_ALPHABET.length]).join('');
}
export function shortCodeFields(code) { return { shortCodeHash: sha256(code), shortCodeCiphertext: encryptInvitationToken(code) }; }

// Short link for staff; creates one for older invitations the first time it is needed.
export async function ensureShortLink(invitation) {
  if (invitation.status === 'REVOKED') return null;
  const existing = decryptInvitationToken(invitation.shortCodeCiphertext);
  if (existing) return invitationShortUrl(existing);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = createShortCode();
    try {
      const updated = await Invitation.findOneAndUpdate(
        { _id: invitation._id, shortCodeHash: { $exists: false } },
        { $set: shortCodeFields(code) },
        { returnDocument: 'after', timestamps: false },
      ).select('+shortCodeCiphertext').lean();
      if (updated) return invitationShortUrl(code);
      // Another request created it meanwhile: use that one.
      const current = await Invitation.findById(invitation._id).select('+shortCodeCiphertext').lean();
      const code2 = decryptInvitationToken(current?.shortCodeCiphertext);
      return code2 ? invitationShortUrl(code2) : null;
    } catch (error) {
      if (error.code !== 11000) throw error; // duplicate code: try another
    }
  }
  return null;
}

// Finds an invitation from either link form: the long token (/invite/...) or the short code (/i/...).
export function findInvitationByPublicToken(token, projection = '') {
  const hashed = sha256(token);
  return Invitation.findOne({ $or: [{ tokenHash: hashed }, { shortCodeHash: hashed }] }).select(projection);
}
export function ticketPublicUrl(token) { return `${env.PUBLIC_APP_URL.replace(/\/$/, '')}/ticket/${token}`; }
export function participantProfileUrl(token) { return `${env.PUBLIC_APP_URL.replace(/\/$/, '')}/participant/${token}`; }

export function publicInvitation(invitation) {
  return {
    invitationCode: invitation.invitationCode,
    recipientName: invitation.recipientName,
    attendeeLimit: invitation.attendeeLimit,
    status: invitation.status,
    registeredParticipantCount: invitation.registeredParticipantCount,
  };
}

export async function createInvitation(body, actor, requestId) {
  const token = createOpaqueToken();
  const invitationCode = randomBytes(6).toString('hex').toUpperCase();
  const shortCode = createShortCode();
  const invitation = await Invitation.create({ ...body, tokenHash: sha256(token), tokenCiphertext: encryptInvitationToken(token), ...shortCodeFields(shortCode), invitationCode });
  await AuditLog.create({ actorUserId: actor._id, action: 'INVITATION_CREATED', entityType: 'invitation', entityId: invitation._id, requestId, after: { invitationCode, recipientName: invitation.recipientName } });
  return { invitation, token, url: invitationShortUrl(shortCode), longUrl: invitationPublicUrl(token) };
}

export async function createInvitationBatch(rows, actor, requestId) {
  const generated = rows.map((row) => ({
    ...row,
    token: createOpaqueToken(),
    shortCode: createShortCode(),
    invitationCode: randomBytes(6).toString('hex').toUpperCase(),
  }));
  const session = await mongoose.startSession();
  let results = [];
  try {
    await session.withTransaction(async () => {
      const created = await Invitation.insertMany(generated.map(({ token, shortCode, invitationCode, ...row }) => ({
        ...row,
        tokenHash: sha256(token),
        tokenCiphertext: encryptInvitationToken(token),
        ...shortCodeFields(shortCode),
        invitationCode,
      })), { session, ordered: true });
      const invitationLogs = created.map((invitation) => ({
        actorUserId: actor._id,
        action: 'INVITATION_CREATED',
        entityType: 'invitation',
        entityId: invitation._id,
        requestId,
        after: { invitationCode: invitation.invitationCode, recipientName: invitation.recipientName, source: 'BATCH_IMPORT' },
      }));
      await AuditLog.insertMany([
        ...invitationLogs,
        { actorUserId: actor._id, action: 'INVITATION_BATCH_CREATED', entityType: 'invitation_batch', requestId, metadata: { count: created.length } },
      ], { session, ordered: true });
      results = created.map((invitation, index) => ({
        recipientName: invitation.recipientName,
        recipientPhone: invitation.recipientPhone,
        attendeeLimit: invitation.attendeeLimit,
        note: invitation.note,
        sentBy: invitation.sentBy,
        invitationCode: invitation.invitationCode,
        url: invitationShortUrl(generated[index].shortCode),
      }));
    });
    return results;
  } finally {
    await session.endSession();
  }
}

// Default name of the n-th companion: "Name +1", "Name +2", …
export const companionName = (inviteeName, number = 1) => `${String(inviteeName).trim().slice(0, 115)} +${number}`;

// Claims the requested character for the invitation, or a random available one when none
// was requested. Returns null only when every character is taken.
export async function claimInvitationCharacter(requestedId, ownerParticipantId, session) {
  const claim = (_id) => Character.findOneAndUpdate(
    { _id, isEnabled: true, assignedParticipantId: null },
    { $set: { assignedParticipantId: ownerParticipantId, assignedAt: new Date() } },
    { returnDocument: 'after', session },
  );
  if (requestedId) {
    const character = await claim(new mongoose.Types.ObjectId(requestedId));
    if (!character) throw new AppError(409, 'CHARACTER_UNAVAILABLE', 'That character was just taken by another guest. Please choose another one.');
    return character;
  }
  // Random pick; retry with fresh samples in case another RSVP grabs the same one first.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const candidates = await Character.aggregate([{ $match: { isEnabled: true, assignedParticipantId: null } }, { $sample: { size: 5 } }, { $project: { _id: 1 } }]).session(session);
    if (!candidates.length) return null;
    for (const { _id } of candidates) {
      const character = await claim(_id);
      if (character) return character;
    }
  }
  return null;
}

export async function submitRsvp(token, body, requestId) {
  const invitation = await findInvitationByPublicToken(token, '+tokenHash');
  const tokenHash = invitation?.tokenHash;
  if (!invitation || invitation.status === 'REVOKED') throw new AppError(404, 'INVITATION_INVALID', 'This invitation was not found or has been cancelled');
  if (invitation.status !== 'PENDING') throw new AppError(409, 'RSVP_ALREADY_SUBMITTED', 'Your RSVP has already been received');
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      if (body.response === 'DECLINED') {
        const changed = await Invitation.findOneAndUpdate(
          { _id: invitation._id, tokenHash, status: 'PENDING', registeredParticipantCount: 0 },
          { $set: { status: 'DECLINED', respondedAt: new Date() } }, { returnDocument: 'after', session },
        );
        if (!changed) throw new AppError(409, 'RSVP_CONFLICT', 'This invitation was just updated. Please reload the page.');
        await AuditLog.create([{ action: 'INVITATION_RSVP_DECLINED', entityType: 'invitation', entityId: invitation._id, requestId }], { session });
        result = { response: 'DECLINED', invitationCode: changed.invitationCode, tickets: [] };
      } else {
        if (body.attendees.length > invitation.attendeeLimit) throw new AppError(400, 'INVITATION_CAPACITY_EXCEEDED', `This invitation admits a maximum of ${invitation.attendeeLimit} ${invitation.attendeeLimit === 1 ? 'guest' : 'guests'}`);
        // The guest may type each companion's name; without one a companion is registered as
        // "<invitee> +1", "<invitee> +2", …
        const attendees = body.attendees.map((attendee, index) => (index === 0 ? attendee : { ...attendee, fullName: attendee.fullName?.trim() || companionName(body.attendees[0].fullName, index) }));
        const requestedCharacterId = body.characterId || body.attendees.find((attendee) => attendee.characterId)?.characterId || null;
        const reservation = await Invitation.findOneAndUpdate(
          { _id: invitation._id, tokenHash, status: 'PENDING', registeredParticipantCount: 0 },
          { $set: { status: 'ATTENDING', respondedAt: new Date(), registeredParticipantCount: body.attendees.length } }, { returnDocument: 'after', session },
        );
        if (!reservation) throw new AppError(409, 'RSVP_CONFLICT', 'This invitation was just updated. Please reload the page.');
        const created = [];
        // One character for the whole invitation, owned by the invitee (attendee 0) and shared
        // with their +1. If none was chosen, an available one is assigned automatically.
        const primaryParticipantId = new mongoose.Types.ObjectId();
        const character = await claimInvitationCharacter(requestedCharacterId, primaryParticipantId, session);
        for (let i = 0; i < attendees.length; i += 1) {
          const attendee = attendees[i];
          const participantId = i === 0 ? primaryParticipantId : new mongoose.Types.ObjectId();
          const ticketToken = createOpaqueToken(32);
          const accessToken = createOpaqueToken(32);
          const [participant] = await Participant.create([{
            _id: participantId,
            participantCode: `BDG-${randomBytes(5).toString('hex').toUpperCase()}`,
            invitationId: invitation._id,
            attendeeIndex: i,
            fullName: attendee.fullName,
            phone: attendee.phone,
            outlet: attendee.outlet,
            department: attendee.department,
            characterId: character?._id || null,
            ticketTokenHash: sha256(ticketToken),
            participantAccessTokenHash: sha256(accessToken),
            ticketTokenCiphertext: encryptInvitationToken(ticketToken),
            participantAccessTokenCiphertext: encryptInvitationToken(accessToken),
          }], { session });
          created.push({ participant, ticketUrl: ticketPublicUrl(ticketToken), profileUrl: participantProfileUrl(accessToken) });
        }
        await AuditLog.create([{ action: 'INVITATION_RSVP_ATTENDING', entityType: 'invitation', entityId: invitation._id, requestId, metadata: { participantCount: created.length } }], { session });
        const characterSummary = character ? { id: String(character._id), name: character.name, category: character.category, assetKey: character.assetKey || '' } : null;
        result = { response: 'ATTENDING', invitationCode: reservation.invitationCode, character: characterSummary, tickets: created.map(({ participant, ticketUrl, profileUrl }) => ({ participantCode: participant.participantCode, fullName: participant.fullName, ticketUrl, profileUrl, checkedIn: false, character: characterSummary })) };
      }
    });
    return result;
  } finally { await session.endSession(); }
}

export async function revokeInvitation(id, actor, requestId) {
  const invitation = await Invitation.findById(id);
  if (!invitation) throw new AppError(404, 'INVITATION_NOT_FOUND', 'Undangan tidak ditemukan');
  if (invitation.status === 'REVOKED') return invitation;
  if (invitation.registeredParticipantCount > 0 || invitation.status === 'ATTENDING') throw new AppError(409, 'INVITATION_HAS_PARTICIPANTS', 'Undangan dengan peserta aktif tidak dapat dibatalkan');
  invitation.status = 'REVOKED';
  invitation.revokedAt = new Date();
  await invitation.save();
  await AuditLog.create({ actorUserId: actor._id, action: 'INVITATION_REVOKED', entityType: 'invitation', entityId: invitation._id, requestId, before: { status: 'PENDING' }, after: { status: invitation.status } });
  return invitation;
}

// Tickets for an invitation that has RSVP'd "attending", shown whenever the guest reopens
// their invitation link (e.g. at check-in). Participants created before tokens were stored
// encrypted get new ticket/profile tokens once; their previous QR/profile links stop working.
export async function invitationTickets(invitation, requestId) {
  const participants = await Participant.find({ invitationId: invitation._id, status: 'ACTIVE' })
    .select('+ticketTokenCiphertext +participantAccessTokenCiphertext participantCode fullName attendeeIndex checkIn characterId')
    .populate('characterId', 'name category assetKey')
    .sort({ attendeeIndex: 1 });
  const tickets = [];
  for (const participant of participants) {
    let ticketToken = decryptInvitationToken(participant.ticketTokenCiphertext);
    let accessToken = decryptInvitationToken(participant.participantAccessTokenCiphertext);
    if (!ticketToken || !accessToken) {
      const nextTicket = ticketToken || createOpaqueToken(32);
      const nextAccess = accessToken || createOpaqueToken(32);
      // Conditional update: if two page loads race, only one reissue wins.
      const updated = await Participant.findOneAndUpdate(
        { _id: participant._id, ticketTokenCiphertext: participant.ticketTokenCiphertext, participantAccessTokenCiphertext: participant.participantAccessTokenCiphertext },
        { $set: {
          ticketTokenHash: sha256(nextTicket), ticketTokenCiphertext: encryptInvitationToken(nextTicket),
          participantAccessTokenHash: sha256(nextAccess), participantAccessTokenCiphertext: encryptInvitationToken(nextAccess),
        } },
        { returnDocument: 'after' },
      ).select('+ticketTokenCiphertext +participantAccessTokenCiphertext');
      if (updated) {
        ticketToken = nextTicket;
        accessToken = nextAccess;
        await AuditLog.create({ action: 'PARTICIPANT_TICKET_REISSUED', entityType: 'participant', entityId: participant._id, requestId, metadata: { reason: 'tokens_not_stored' } });
      } else {
        const fresh = await Participant.findById(participant._id).select('+ticketTokenCiphertext +participantAccessTokenCiphertext');
        ticketToken = decryptInvitationToken(fresh?.ticketTokenCiphertext);
        accessToken = decryptInvitationToken(fresh?.participantAccessTokenCiphertext);
      }
    }
    if (!ticketToken) continue;
    tickets.push({
      participantCode: participant.participantCode,
      fullName: participant.fullName,
      ticketUrl: ticketPublicUrl(ticketToken),
      profileUrl: accessToken ? participantProfileUrl(accessToken) : null,
      checkedIn: participant.checkIn?.status === 'CHECKED_IN',
      character: participant.characterId ? { id: String(participant.characterId._id), name: participant.characterId.name, category: participant.characterId.category, assetKey: participant.characterId.assetKey || '' } : null,
    });
  }
  return tickets;
}
