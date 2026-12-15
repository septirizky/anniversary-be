import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/errorHandler.js';
import { AuditLog } from '../../models/AuditLog.js';
import { Participant } from '../../models/Participant.js';
import { StaffUser } from '../../models/StaffUser.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { hashPassword } from '../auth/auth.service.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { decryptInvitationToken, encryptInvitationToken } from '../invitations/invitationLinkVault.js';
import { checkinRouter } from './checkin.routes.js';

// Check-in desk links: volunteers open /desk/<token> and scan tickets without signing in.
// Each link is a DESK staff account (role CHECKIN_OPERATOR) that cannot log in; the token
// is stored as a SHA-256 hash (plus an encrypted copy so admins can copy the link again).
// Links expire and can be switched off or deleted at any time from the dashboard.
const DESK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const deskUrl = (token) => `${env.CLIENT_ORIGIN.replace(/\/$/, '')}/desk/${token}`;

function present(desk, checkedIn = 0) {
  const token = decryptInvitationToken(desk.deskTokenEncrypted);
  const expired = desk.deskExpiresAt && desk.deskExpiresAt <= new Date();
  return {
    id: String(desk._id),
    label: desk.displayName,
    isActive: desk.isActive,
    expiresAt: desk.deskExpiresAt,
    status: !desk.isActive ? 'DISABLED' : expired ? 'EXPIRED' : 'ACTIVE',
    url: token ? deskUrl(token) : null,
    checkedIn,
    createdAt: desk.createdAt,
  };
}

async function audit(actorId, action, desk, requestId, metadata = {}) {
  await AuditLog.create({ actorUserId: actorId, action, entityType: 'checkin_desk', entityId: desk._id, requestId, metadata: { label: desk.displayName, ...metadata } });
}

const createSchema = z.object({
  label: z.string().trim().min(2, 'Nama meja minimal 2 karakter').max(40),
  validHours: z.coerce.number().int().refine((value) => [6, 12, 24, 48, 72].includes(value), 'Masa berlaku tidak valid').default(24),
}).strict();
const updateSchema = z.object({ isActive: z.boolean() }).strict();
const idParam = (req) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError(400, 'VALIDATION_ERROR', 'ID meja tidak valid');
  return req.params.id;
};
const findDesk = async (id) => {
  const desk = await StaffUser.findOne({ _id: id, kind: 'DESK', deskTokenEncrypted: { $exists: true } }).select('+deskTokenEncrypted');
  if (!desk) throw new AppError(404, 'DESK_NOT_FOUND', 'Link meja check-in tidak ditemukan');
  return desk;
};
const countFor = async (desk) => Participant.countDocuments({ 'checkIn.checkedInBy': desk._id });

export const adminCheckinDeskRouter = Router();
adminCheckinDeskRouter.use(requireRoles('ADMIN'));
adminCheckinDeskRouter.get('/', async (req, res, next) => {
  try {
    const desks = await StaffUser.find({ kind: 'DESK', deskTokenEncrypted: { $exists: true } }).select('+deskTokenEncrypted').sort({ createdAt: 1 }).lean();
    const counts = await Promise.all(desks.map(countFor));
    return res.json({ success: true, data: { desks: desks.map((desk, index) => present(desk, counts[index])) }, requestId: req.id });
  } catch (error) { return next(error); }
});
adminCheckinDeskRouter.post('/', validateRequest(createSchema), async (req, res, next) => {
  try {
    const token = randomBytes(32).toString('base64url');
    const desk = await StaffUser.create({
      kind: 'DESK',
      username: `desk-${randomBytes(8).toString('hex')}`,
      // Random, never shown: desk accounts are also rejected by the login endpoint.
      passwordHash: await hashPassword(randomBytes(32).toString('hex')),
      displayName: req.body.label,
      role: 'CHECKIN_OPERATOR',
      isActive: true,
      deskTokenHash: hash(token),
      deskTokenEncrypted: encryptInvitationToken(token),
      deskExpiresAt: new Date(Date.now() + req.body.validHours * 3600 * 1000),
      createdBy: req.user._id,
    });
    await audit(req.user._id, 'CHECKIN_DESK_CREATED', desk, req.id, { validHours: req.body.validHours });
    return res.status(201).json({ success: true, data: { desk: { ...present(desk), url: deskUrl(token) } }, requestId: req.id });
  } catch (error) { return next(error); }
});
adminCheckinDeskRouter.patch('/:id', validateRequest(updateSchema), async (req, res, next) => {
  try {
    const desk = await findDesk(idParam(req));
    desk.isActive = req.body.isActive;
    await desk.save();
    await audit(req.user._id, desk.isActive ? 'CHECKIN_DESK_ENABLED' : 'CHECKIN_DESK_DISABLED', desk, req.id);
    return res.json({ success: true, data: { desk: present(desk, await countFor(desk)) }, requestId: req.id });
  } catch (error) { return next(error); }
});
adminCheckinDeskRouter.delete('/:id', async (req, res, next) => {
  try {
    const desk = await findDesk(idParam(req));
    // Keep the account (check-ins reference it as operator) but remove the link for good.
    await StaffUser.updateOne({ _id: desk._id }, { $set: { isActive: false, displayName: `${desk.displayName} (dihapus)`.slice(0, 100), deskExpiresAt: new Date() }, $unset: { deskTokenHash: '', deskTokenEncrypted: '' } });
    await audit(req.user._id, 'CHECKIN_DESK_DELETED', desk, req.id);
    return res.json({ success: true, data: { deleted: true }, requestId: req.id });
  } catch (error) { return next(error); }
});

// Public desk access: the token comes in the X-Desk-Token header.
export async function requireDeskToken(req, _res, next) {
  try {
    const token = req.get('x-desk-token') || '';
    if (!DESK_TOKEN_PATTERN.test(token)) throw new AppError(401, 'DESK_LINK_INVALID', 'Link meja check-in tidak valid.');
    const desk = await StaffUser.findOne({ kind: 'DESK', deskTokenHash: hash(token) }).select('_id username displayName role isActive deskExpiresAt');
    if (!desk) throw new AppError(401, 'DESK_LINK_INVALID', 'Link meja check-in tidak valid.');
    if (!desk.isActive) throw new AppError(401, 'DESK_LINK_DISABLED', 'Link meja check-in ini sudah dinonaktifkan admin.');
    if (desk.deskExpiresAt && desk.deskExpiresAt <= new Date()) throw new AppError(401, 'DESK_LINK_EXPIRED', 'Masa berlaku link meja check-in sudah habis. Minta link baru ke admin.');
    req.user = desk;
    return next();
  } catch (error) { return next(error); }
}

export const deskRouter = Router();
deskRouter.use(requireDeskToken);
deskRouter.get('/me', (req, res) => res.json({ success: true, data: { desk: { label: req.user.displayName, expiresAt: req.user.deskExpiresAt } }, requestId: req.id }));
deskRouter.use('/checkins', checkinRouter);
