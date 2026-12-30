import mongoose from 'mongoose';
import { AppError } from '../../middleware/errorHandler.js';
import { Invitation, MAX_PARTY_SIZE } from '../../models/Invitation.js';
import { Participant } from '../../models/Participant.js';
import { Character } from '../../models/Character.js';
import { AuditLog } from '../../models/AuditLog.js';
import { buildXlsx } from '../../shared/xlsx.js';
import { decryptInvitationToken, encryptInvitationToken } from './invitationLinkVault.js';
import { invitationTickets } from './invitation.service.js';
import { createInvitation, createInvitationBatch, createOpaqueToken, createShortCode, ensureShortLink, findInvitationByPublicToken, invitationShortUrl, publicInvitation, sha256, shortCodeFields, submitRsvp, revokeInvitation } from './invitation.service.js';

export async function createInvitationHandler(req, res, next) {
  try {
    const created = await createInvitation(req.body, req.user, req.id);
    return res.status(201).json({ success: true, data: { invitation: { ...publicInvitation(created.invitation), id: created.invitation.id, recipientPhone: created.invitation.recipientPhone, url: created.url } }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function createInvitationBatchHandler(req, res, next) {
  try {
    const invitations = await createInvitationBatch(req.body.invitations, req.user, req.id);
    return res.status(201).json({ success: true, data: { count: invitations.length, invitations }, requestId: req.id });
  } catch (error) { return next(error); }
}


function invitationFilter(query) {
  const filter = {};
  if (query.status && ['PENDING', 'ATTENDING', 'DECLINED', 'REVOKED'].includes(query.status)) filter.status = query.status;
  if (query.search) {
    const escaped = String(query.search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = ['recipientName', 'recipientPhone', 'invitationCode', 'note', 'sentBy'].map((field) => ({ [field]: { $regex: escaped, $options: 'i' } }));
  }
  return filter;
}

// Short link for staff (null when revoked). The long /invite/<token> link keeps working.
const linkFor = (item) => ensureShortLink(item);

export async function listInvitations(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const filter = invitationFilter(req.query);
    const [items, total] = await Promise.all([Invitation.find(filter).select('-tokenHash +shortCodeCiphertext').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Invitation.countDocuments(filter)]);
    return res.json({ success: true, data: { invitations: await Promise.all(items.map(async ({ shortCodeCiphertext, ...item }) => ({ ...item, id: item._id.toString(), url: await linkFor({ ...item, shortCodeCiphertext }) }))) }, meta: { page, limit, total }, requestId: req.id });
  } catch (error) { return next(error); }
}

const EXPORT_LIMIT = 5000;
const RSVP_LABELS = { PENDING: 'Belum konfirmasi', ATTENDING: 'Hadir', DECLINED: 'Tidak hadir', REVOKED: 'Dibatalkan' };

export async function exportInvitations(req, res, next) {
  try {
    const filter = invitationFilter(req.query);
    const items = await Invitation.find(filter).select('-tokenHash +shortCodeCiphertext').sort({ createdAt: 1 }).limit(EXPORT_LIMIT).lean();
    const links = await Promise.all(items.map(linkFor));
    const guests = await Participant.find({ invitationId: { $in: items.map((item) => item._id) }, status: 'ACTIVE' }).select('invitationId attendeeIndex fullName checkIn.status').sort({ attendeeIndex: 1 }).lean();
    const guestsByInvitation = new Map();
    for (const guest of guests) {
      const key = String(guest.invitationId);
      if (!guestsByInvitation.has(key)) guestsByInvitation.set(key, []);
      guestsByInvitation.get(key).push(guest);
    }
    const formatTime = (value) => (value ? new Date(value).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '');
    const rows = items.map((item, index) => {
      const attending = item.status === 'ATTENDING' ? (guestsByInvitation.get(String(item._id)) || []) : [];
      return [
        item.recipientName,
        item.recipientPhone || '',
        String(item.attendeeLimit),
        item.note || '',
        item.sentBy || '',
        item.invitationCode,
        links[index] || (item.status === 'REVOKED' ? '(dibatalkan)' : '(link belum dapat dibuat - coba ekspor ulang)'),
        RSVP_LABELS[item.status] || item.status,
        item.status === 'ATTENDING' ? String(attending.length) : '',
        attending.map((guest) => guest.fullName).join(', '),
        item.status === 'ATTENDING' ? `${attending.filter((guest) => guest.checkIn?.status === 'CHECKED_IN').length}/${attending.length}` : '',
        formatTime(item.respondedAt),
      ];
    });
    const file = buildXlsx({
      sheetName: 'Undangan',
      header: ['Nama penerima', 'Nomor WhatsApp', 'Jumlah', 'Keterangan', 'Pengirim undangan', 'Kode undangan', 'Link undangan', 'Konfirmasi kehadiran', 'Jumlah hadir', 'Nama tamu hadir', 'Sudah check-in', 'Waktu konfirmasi (WIB)'],
      rows,
      widths: [30, 18, 9, 40, 20, 16, 70, 20, 12, 50, 14, 22],
    });
    await AuditLog.create({ actorUserId: req.user._id, action: 'INVITATIONS_EXPORTED', entityType: 'invitation', requestId: req.id, metadata: { count: rows.length, attending: items.filter((item) => item.status === 'ATTENDING').length, withLinks: rows.filter((row) => row[6].startsWith('http')).length } });
    const stamp = new Date().toISOString().slice(0, 10);
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="undangan-bdg-25th-${stamp}.xlsx"`);
    res.set('Cache-Control', 'no-store');
    return res.send(file);
  } catch (error) { return next(error); }
}

export async function getInvitation(req, res, next) {
  try {
    const invitation = await findInvitationByPublicToken(req.params.token, '-tokenHash').lean();
    if (!invitation || invitation.status === 'REVOKED') throw new AppError(404, 'INVITATION_INVALID', 'This invitation was not found or has been cancelled');
    const tickets = invitation.status === 'ATTENDING' ? await invitationTickets(invitation, req.id) : [];
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, data: { invitation: { ...publicInvitation(invitation), tickets } }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function rsvp(req, res, next) {
  try { return res.json({ success: true, data: await submitRsvp(req.params.token, req.body, req.id), requestId: req.id }); }
  catch (error) { return next(error); }
}


export async function getAdminInvitation(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invitation ID is invalid');
    const invitation = await Invitation.findById(req.params.id).select('-tokenHash').lean();
    if (!invitation) throw new AppError(404, 'INVITATION_NOT_FOUND', 'Undangan tidak ditemukan');
    const participants = await Participant.find({ invitationId: invitation._id }).populate('characterId', 'name category').select('participantCode fullName status characterId attendeeIndex').sort({ attendeeIndex: 1 }).lean();
    return res.json({ success: true, data: { invitation: { ...invitation, id: invitation._id.toString() }, participants: participants.map((item) => ({ ...item, id: item._id.toString() })) }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function rotateInvitationLink(req, res, next) {
  try {
    const invitation = await Invitation.findOne({ _id: req.params.id, status: 'PENDING' });
    if (!invitation) throw new AppError(409, 'INVITATION_NOT_ROTATABLE', 'Hanya undangan yang menunggu RSVP dapat dibuatkan tautan baru');
    const token = createOpaqueToken();
    const shortCode = createShortCode();
    invitation.tokenHash = sha256(token);
    invitation.tokenCiphertext = encryptInvitationToken(token);
    Object.assign(invitation, shortCodeFields(shortCode));
    await invitation.save();
    await AuditLog.create({ actorUserId: req.user._id, action: 'INVITATION_LINK_ROTATED', entityType: 'invitation', entityId: invitation._id, requestId: req.id });
    return res.json({ success: true, data: { url: invitationShortUrl(shortCode) }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function updateInvitation(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invitation ID is invalid');
    const invitation = await Invitation.findOneAndUpdate({ _id: req.params.id, status: 'PENDING' }, { $set: req.body }, { returnDocument: 'after', runValidators: true }).select('-tokenHash');
    if (!invitation) throw new AppError(404, 'INVITATION_NOT_EDITABLE', 'Undangan tidak ditemukan atau RSVP sudah diproses');
    await AuditLog.create({ actorUserId: req.user._id, action: 'INVITATION_UPDATED', entityType: 'invitation', entityId: invitation._id, requestId: req.id, after: req.body });
    return res.json({ success: true, data: { invitation }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function revokeInvitationHandler(req, res, next) {
  try { const invitation = await revokeInvitation(req.params.id, req.user, req.id); return res.json({ success: true, data: { invitation: publicInvitation(invitation) }, requestId: req.id }); }
  catch (error) { return next(error); }
}

function participantFilter(query) {
  const filter = {};
  if (query.status && ['ACTIVE', 'CANCELLED'].includes(query.status)) filter.status = query.status;
  if (query.invitationId && mongoose.isValidObjectId(query.invitationId)) filter.invitationId = query.invitationId;
  if (query.search) {
    const escaped = String(query.search).trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ fullName: { $regex: escaped, $options: 'i' } }, { participantCode: { $regex: escaped, $options: 'i' } }, { phone: { $regex: escaped, $options: 'i' } }];
  }
  return filter;
}

export async function exportParticipants(req, res, next) {
  try {
    // Only confirmed guests (ACTIVE): cancelled participants are not coming.
    const filter = { ...participantFilter(req.query), status: 'ACTIVE' };
    const items = await Participant.find(filter)
      .populate('characterId', 'name')
      .populate('invitationId', 'invitationCode recipientName recipientPhone note sentBy respondedAt')
      .sort({ createdAt: 1, attendeeIndex: 1 }).limit(EXPORT_LIMIT * MAX_PARTY_SIZE).lean();
    const isAdmin = req.user.role === 'ADMIN';
    const formatTime = (value) => (value ? new Date(value).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '');
    const header = ['Nama peserta', 'Peran', 'Kode peserta', 'Penerima undangan', 'Kode undangan', ...(isAdmin ? ['Nomor WhatsApp'] : []), 'Keterangan', 'Pengirim undangan', 'Karakter', 'Check-in', 'Waktu check-in (WIB)', 'Waktu konfirmasi (WIB)'];
    const rows = items.map((item) => {
      const invitation = item.invitationId || {};
      const checkedIn = item.checkIn?.status === 'CHECKED_IN';
      return [
        item.fullName,
        item.attendeeIndex === 0 ? 'Tamu utama' : `Pendamping ${item.attendeeIndex}`,
        item.participantCode,
        invitation.recipientName || '',
        invitation.invitationCode || '',
        ...(isAdmin ? [item.phone || invitation.recipientPhone || ''] : []),
        invitation.note || '',
        invitation.sentBy || '',
        item.characterId?.name || '',
        checkedIn ? 'Sudah' : 'Belum',
        checkedIn ? formatTime(item.checkIn.checkedInAt) : '',
        formatTime(invitation.respondedAt),
      ];
    });
    const file = buildXlsx({
      sheetName: 'Peserta hadir',
      header,
      rows,
      widths: [30, 14, 18, 30, 16, ...(isAdmin ? [18] : []), 40, 20, 24, 10, 22, 22],
    });
    await AuditLog.create({ actorUserId: req.user._id, action: 'PARTICIPANTS_EXPORTED', entityType: 'participant', requestId: req.id, metadata: { count: rows.length, checkedIn: items.filter((item) => item.checkIn?.status === 'CHECKED_IN').length } });
    const stamp = new Date().toISOString().slice(0, 10);
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="peserta-hadir-bdg-25th-${stamp}.xlsx"`);
    res.set('Cache-Control', 'no-store');
    return res.send(file);
  } catch (error) { return next(error); }
}

export async function listParticipants(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const filter = participantFilter(req.query);
    const [items, total] = await Promise.all([Participant.find(filter).populate('characterId', 'code name category').populate('invitationId', 'invitationCode recipientName').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Participant.countDocuments(filter)]);
    return res.json({ success: true, data: { participants: items.map((item) => { const participant = { ...item, id: item._id.toString() }; if (req.user.role !== 'ADMIN') { delete participant.phone; delete participant.outlet; delete participant.department; } return participant; }) }, meta: { page, limit, total }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function getParticipant(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw new AppError(400, 'VALIDATION_ERROR', 'Participant ID is invalid');
    const participant = await Participant.findById(req.params.id).populate('characterId', 'code name category assetKey').populate('invitationId', 'invitationCode recipientName status').lean();
    if (!participant) throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan');
    if (req.user.role !== 'ADMIN') { delete participant.phone; delete participant.outlet; delete participant.department; }
    return res.json({ success: true, data: { participant: { ...participant, id: participant._id.toString() } }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function listCharacters(req, res, next) {
  try {
    const availableOnly = req.query.available !== 'false';
    const filter = { isEnabled: true, ...(availableOnly ? { assignedParticipantId: null } : {}) };
    const characters = await Character.find(filter).select('_id code name category assetKey isEnabled').sort({ category: 1, code: 1 }).lean();
    return res.json({ success: true, data: { characters: characters.map((item) => ({ ...item, id: item._id.toString() })) }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function ticketDetails(req, res, next) {
  try {
    const tokenHash = sha256(req.params.token);
    const participant = await Participant.findOne({ ticketTokenHash: tokenHash, status: 'ACTIVE' }).select('+ticketTokenHash +participantAccessTokenCiphertext').populate('characterId', 'code name category assetKey').populate('invitationId', 'invitationCode').lean();
    if (!participant) throw new AppError(404, 'TICKET_INVALID', 'Tiket tidak valid atau sudah dibatalkan');
    const character = participant.characterId;
    // The ticket holder may also play the games from this phone (e.g. a +1 who received
    // their ticket link from the invitee), so the participant access token is included.
    const playToken = decryptInvitationToken(participant.participantAccessTokenCiphertext);
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, data: { participant: { participantCode: participant.participantCode, fullName: participant.fullName, status: participant.status }, character: character ? { name: character.name, category: character.category, code: character.code, assetKey: character.assetKey || '' } : null, playToken: playToken || null, event: { name: 'BDG Anniversary Experience' } }, requestId: req.id });
  } catch (error) { return next(error); }
}
