import mongoose from 'mongoose';
import { randomInt } from 'node:crypto';
import { AppError } from '../../middleware/errorHandler.js';
import { AuditLog } from '../../models/AuditLog.js';
import { Draw } from '../../models/Draw.js';
import { DrawEntry } from '../../models/DrawEntry.js';
import { Invitation } from '../../models/Invitation.js';
import { Participant } from '../../models/Participant.js';
import { Prize } from '../../models/Prize.js';
import { PrizeCategory } from '../../models/PrizeCategory.js';
import { publishDrawUpdate } from '../../sockets/index.js';
import { photoUrlsFor } from '../photos/photo.service.js';
import { logger } from '../../shared/logger.js';

const activeDrawStatuses = ['DRAFT', 'READY', 'WINNER_LOCKED', 'REVEALED'];
const winnerStatuses = ['WINNER_LOCKED', 'REVEALED', 'COMPLETED'];
const safeId = (value) => value?.toString?.() ?? null;

function drawView(draw, { reveal = false, includePool = false } = {}) {
  const prize = draw.prizeId && typeof draw.prizeId === 'object' ? draw.prizeId : null;
  const category = prize?.categoryId && typeof prize.categoryId === 'object' ? prize.categoryId : null;
  const prizeSnapshot = draw.prizeSnapshot ?? {};
  const showWinner = reveal && ['REVEALED', 'COMPLETED'].includes(draw.status) && draw.winnerParticipantId;
  const winner = showWinner && typeof draw.winnerParticipantId === 'object' ? draw.winnerParticipantId : null;
  return {
    id: safeId(draw._id), status: draw.status, sequenceNumber: draw.sequenceNumber,
    prize: prize ? { id: safeId(prize._id), name: prizeSnapshot.name ?? prize.name, description: prizeSnapshot.description ?? prize.description, category: prizeSnapshot.categoryName ?? category?.name ?? '' } : null,
    eligibleCount: draw.eligibleCount, selectionEligibleCount: draw.selectionEligibleCount,
    eligibilitySnapshotAt: draw.eligibilitySnapshotAt, winnerLockedAt: draw.winnerLockedAt,
    revealedAt: draw.revealedAt, completedAt: draw.completedAt,
    winner: winner ? { name: winner.fullName, character: winner.characterId?.name ?? '', photoUrl: draw.winnerPhotoUrl ?? null } : null,
    ...(includePool ? { displayPool: draw.displayPool ?? [] } : {}),
  };
}

async function populated(drawId, { reveal = false, includePool = false, session } = {}) {
  let query = Draw.findById(drawId).populate({ path: 'prizeId', populate: { path: 'categoryId', model: 'PrizeCategory' } });
  if (reveal) query = query.select('+winnerParticipantId').populate({ path: 'winnerParticipantId', select: 'fullName characterId', populate: { path: 'characterId', select: 'name' } });
  if (session) query = query.session(session);
  const draw = await query;
  if (!draw) throw new AppError(404, 'DRAW_NOT_FOUND', 'Undian tidak ditemukan.');
  if (includePool && draw.status !== 'CANCELLED') {
    const entries = await DrawEntry.find({ drawId, eligibleAtLock: true }).select('participantId displayNameSnapshot characterNameSnapshot -_id').lean();
    // Stage only (staff): each guest's own photo when they added one; ids are not sent.
    const winnerId = reveal && ['REVEALED', 'COMPLETED'].includes(draw.status) && draw.winnerParticipantId?._id ? String(draw.winnerParticipantId._id) : null;
    const photos = await photoUrlsFor([...entries.map((entry) => entry.participantId), winnerId]).catch((error) => {
      logger.warn({ errorName: error.name }, 'Lucky draw photos unavailable; showing characters');
      return new Map();
    });
    draw.displayPool = entries.map(({ participantId, displayNameSnapshot, characterNameSnapshot }) => ({ name: displayNameSnapshot, character: characterNameSnapshot, photoUrl: photos.get(String(participantId)) ?? null }));
    if (winnerId) draw.winnerPhotoUrl = photos.get(winnerId) ?? null;
  }
  return draw;
}

async function audit(actorId, action, entityId, requestId, metadata = {}, session) {
  await AuditLog.create([{ actorUserId: actorId, action, entityType: 'lucky_draw', entityId, requestId, metadata }], session ? { session } : undefined);
}

export async function listCategories() {
  return PrizeCategory.find().sort({ displayOrder: 1, name: 1 }).lean();
}
export async function createCategory(input, actorId, requestId) {
  const [category] = await PrizeCategory.create([{ ...input, key: input.key.toLowerCase(), createdBy: actorId }]);
  await audit(actorId, 'DRAW_CATEGORY_CREATED', category._id, requestId, { name: category.name });
  return category;
}
export async function updateCategory(id, input, actorId, requestId) {
  const category = await PrizeCategory.findByIdAndUpdate(id, { $set: input }, { new: true, runValidators: true });
  if (!category) throw new AppError(404, 'DRAW_CATEGORY_NOT_FOUND', 'Kategori tidak ditemukan.');
  await audit(actorId, 'DRAW_CATEGORY_UPDATED', category._id, requestId, input);
  return category;
}
export async function listPrizes({ includeInactive = true } = {}) {
  const filter = includeInactive ? {} : { isActive: true };
  const categoryOptions = includeInactive ? { select: 'name key isActive' } : { select: 'name key isActive', match: { isActive: true } };
  const prizes = await Prize.find(filter).populate({ path: 'categoryId', ...categoryOptions }).sort({ displayOrder: 1, name: 1 }).lean();
  return includeInactive ? prizes : prizes.filter((prize) => prize.categoryId);
}
export async function createPrize(input, actorId, requestId) {
  const category = await PrizeCategory.findOne({ _id: input.categoryId, isActive: true });
  if (!category) throw new AppError(400, 'DRAW_CATEGORY_INVALID', 'Pilih kategori undian yang aktif.');
  const [prize] = await Prize.create([{ ...input, createdBy: actorId }]);
  await audit(actorId, 'DRAW_PRIZE_CREATED', prize._id, requestId, { name: prize.name, quantity: prize.quantity });
  return Prize.findById(prize._id).populate('categoryId', 'name key').lean();
}
export async function updatePrize(id, input, actorId, requestId) {
  const prize = await Prize.findByIdAndUpdate(id, { $set: input }, { new: true, runValidators: true }).populate('categoryId', 'name key');
  if (!prize) throw new AppError(404, 'DRAW_PRIZE_NOT_FOUND', 'Hadiah tidak ditemukan.');
  await audit(actorId, 'DRAW_PRIZE_UPDATED', prize._id, requestId, input);
  return prize;
}

async function eligibleParticipants(session) {
  const attending = await Invitation.find({ status: 'ATTENDING' }).distinct('_id').session(session);
  const winners = await Draw.distinct('winnerParticipantId', { status: { $in: winnerStatuses } }).session(session);
  const participants = await Participant.find({ invitationId: { $in: attending }, status: 'ACTIVE', 'checkIn.status': 'CHECKED_IN', _id: { $nin: winners } })
    .select('_id fullName characterId').populate('characterId', 'name').session(session).lean();
  return participants;
}

export async function prepareDraw({ prizeId, idempotencyKey }, actorId, requestId) {
  const existing = await Draw.findOne({ createdBy: actorId, idempotencyKey }).populate({ path: 'prizeId', populate: { path: 'categoryId', model: 'PrizeCategory' } });
  if (existing) {
    if (existing.prizeId?._id?.toString() !== prizeId) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'Kunci idempotensi sudah digunakan untuk hadiah lain.');
    return { draw: drawView(existing), duplicate: true };
  }
  const session = await mongoose.startSession();
  let drawId;
  try {
    await session.withTransaction(async () => {
      const prize = await Prize.findOne({ _id: prizeId, isActive: true }).session(session);
      if (!prize) throw new AppError(404, 'DRAW_PRIZE_NOT_FOUND', 'Hadiah aktif tidak ditemukan.');
      const category = await PrizeCategory.findOne({ _id: prize.categoryId, isActive: true }).session(session);
      if (!category) throw new AppError(409, 'DRAW_CATEGORY_INACTIVE', 'Kategori hadiah tidak aktif.');
      const current = await Draw.find({ prizeId }).session(session);
      if (current.some((draw) => activeDrawStatuses.includes(draw.status))) throw new AppError(409, 'DRAW_ALREADY_ACTIVE', 'Undian hadiah ini masih berlangsung.');
      if (current.filter((draw) => draw.status !== 'CANCELLED').length >= prize.quantity) throw new AppError(409, 'DRAW_QUANTITY_EXHAUSTED', 'Seluruh hadiah dalam jumlah ini sudah diproses.');
      const pool = await eligibleParticipants(session);
      if (!pool.length) throw new AppError(409, 'DRAW_POOL_EMPTY', 'Belum ada peserta yang memenuhi syarat undian.');
      const nextSequence = current.reduce((maximum, item) => Math.max(maximum, item.sequenceNumber), 0) + 1;
      const [draw] = await Draw.create([{ prizeId, prizeSnapshot: { name: prize.name, categoryName: category.name, description: prize.description }, sequenceNumber: nextSequence, idempotencyKey, createdBy: actorId, eligibilitySnapshotAt: new Date(), eligibleCount: pool.length }], { session });
      drawId = draw._id;
      await DrawEntry.insertMany(pool.map((p) => ({ drawId, participantId: p._id, displayNameSnapshot: p.fullName, characterNameSnapshot: p.characterId?.name ?? '' })), { session });
      await audit(actorId, 'DRAW_PREPARED', drawId, requestId, { prizeId, prizeName: prize.name, categoryName: category.name, eligibleCount: pool.length, ruleVersion: draw.ruleVersion }, session);
    });
  } catch (error) {
    if (error.code === 11000) {
      const same = await Draw.findOne({ createdBy: actorId, idempotencyKey }).populate({ path: 'prizeId', populate: { path: 'categoryId', model: 'PrizeCategory' } });
      if (same) return { draw: drawView(same), duplicate: true };
      throw new AppError(409, 'DRAW_CONFLICT', 'Undian sedang diproses. Segarkan status sebelum mencoba lagi.');
    }
    throw error;
  } finally { await session.endSession(); }
  const draw = await populated(drawId);
  const data = drawView(draw);
  publishDrawUpdate('draw:prepared', data);
  return { draw: data, duplicate: false };
}

export async function getDraw(id, { stage = false } = {}) {
  const draw = await populated(id, { reveal: true, includePool: stage });
  return drawView(draw, { reveal: true, includePool: stage });
}
export async function listDraws() {
  const draws = await Draw.find().sort({ createdAt: -1 }).select('+winnerParticipantId')
    .populate({ path: 'prizeId', populate: { path: 'categoryId', model: 'PrizeCategory' } })
    .populate({ path: 'winnerParticipantId', select: 'fullName characterId', populate: { path: 'characterId', select: 'name' } }).lean();
  return draws.map((draw) => drawView(draw, { reveal: true }));
}
export async function operatorState() {
  const draw = await Draw.findOne({ status: { $in: activeDrawStatuses } }).sort({ createdAt: -1 }).select('_id');
  return { activeDraw: draw ? await getDraw(draw._id, { stage: true }) : null, prizes: await listPrizes({ includeInactive: false }), recent: (await listDraws()).slice(0, 10) };
}

export async function setReady(id, actorId, requestId) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const draw = await Draw.findOneAndUpdate({ _id: id, status: 'DRAFT' }, { $set: { status: 'READY' } }, { new: true, session });
      if (!draw) {
        const existing = await Draw.findById(id).session(session);
        if (existing?.status === 'READY') return;
        throw new AppError(409, 'DRAW_INVALID_TRANSITION', 'Undian tidak dapat disiapkan dari status saat ini.');
      }
      await audit(actorId, 'DRAW_READY', draw._id, requestId, {}, session);
    });
  } finally { await session.endSession(); }
  const data = await getDraw(id);
  publishDrawUpdate('draw:ready', data);
  return data;
}

export async function lockWinner(id, actorId, requestId) {
  const session = await mongoose.startSession();
  let changed = false;
  try {
    await session.withTransaction(async () => {
      const draw = await Draw.findById(id).session(session);
      if (!draw) throw new AppError(404, 'DRAW_NOT_FOUND', 'Undian tidak ditemukan.');
      if (draw.status === 'WINNER_LOCKED' || draw.status === 'REVEALED' || draw.status === 'COMPLETED') return;
      if (draw.status !== 'READY') throw new AppError(409, 'DRAW_INVALID_TRANSITION', 'Pemenang hanya dapat dikunci pada undian yang siap.');
      const entries = await DrawEntry.find({ drawId: draw._id, eligibleAtLock: true }).select('participantId').session(session).lean();
      const candidateIds = entries.map((entry) => entry.participantId);
      const winners = await Draw.distinct('winnerParticipantId', { status: { $in: winnerStatuses } }).session(session);
      const invitations = await Invitation.find({ status: 'ATTENDING' }).distinct('_id').session(session);
      const validParticipants = await Participant.find({ _id: { $in: candidateIds, $nin: winners }, invitationId: { $in: invitations }, status: 'ACTIVE', 'checkIn.status': 'CHECKED_IN' }).select('_id').session(session).lean();
      if (!validParticipants.length) throw new AppError(409, 'DRAW_POOL_EMPTY', 'Tidak ada peserta yang masih memenuhi syarat.');
      await DrawEntry.updateMany({ drawId: draw._id }, { $set: { eligibleAtLock: false } }, { session });
      await DrawEntry.updateMany({ drawId: draw._id, participantId: { $in: validParticipants.map((participant) => participant._id) } }, { $set: { eligibleAtLock: true } }, { session });
      const selected = validParticipants[randomInt(validParticipants.length)];
      const now = new Date();
      const updated = await Draw.findOneAndUpdate({ _id: draw._id, status: 'READY', winnerParticipantId: null }, { $set: { status: 'WINNER_LOCKED', winnerParticipantId: selected._id, winnerLockedAt: now, selectionEligibleCount: validParticipants.length, selectionSnapshotAt: now } }, { new: true, session });
      if (!updated) throw new AppError(409, 'DRAW_CONFLICT', 'Undian sedang dikunci oleh operator lain.');
      changed = true;
      await audit(actorId, 'DRAW_WINNER_LOCKED', draw._id, requestId, { eligibleCount: validParticipants.length, winnerParticipantId: selected._id }, session);
    });
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, 'DRAW_WINNER_CONFLICT', 'Peserta terpilih sudah dikunci pada hadiah lain. Buat ulang undian untuk melanjutkan.');
    throw error;
  } finally { await session.endSession(); }
  const data = await getDraw(id, { stage: true });
  if (changed) publishDrawUpdate('draw:animation-start', { ...data, winner: null });
  return data;
}

export async function revealWinner(id, actorId, requestId) {
  const session = await mongoose.startSession();
  let changed = false;
  try {
    await session.withTransaction(async () => {
      const draw = await Draw.findOneAndUpdate({ _id: id, status: 'WINNER_LOCKED' }, { $set: { status: 'REVEALED', revealedAt: new Date(), revealedBy: actorId } }, { new: true, session }).select('+winnerParticipantId');
      if (!draw) {
        const existing = await Draw.findById(id).select('+winnerParticipantId').session(session);
        if (existing?.status === 'REVEALED' || existing?.status === 'COMPLETED') return;
        throw new AppError(409, 'DRAW_INVALID_TRANSITION', 'Pemenang belum dikunci atau undian sudah berakhir.');
      }
      changed = true;
      await audit(actorId, 'DRAW_WINNER_REVEALED', draw._id, requestId, { winnerParticipantId: draw.winnerParticipantId }, session);
    });
  } finally { await session.endSession(); }
  const data = await getDraw(id, { stage: true });
  if (changed) publishDrawUpdate('draw:winner-revealed', data);
  return data;
}

export async function completeDraw(id, actorId, requestId) {
  const session = await mongoose.startSession();
  let changed = false;
  try {
    await session.withTransaction(async () => {
      const receivedAt = new Date();
      const draw = await Draw.findOneAndUpdate({ _id: id, status: 'REVEALED' }, { $set: { status: 'COMPLETED', completedAt: receivedAt, completedBy: actorId, prizeReceivedAt: receivedAt, prizeReceivedBy: actorId } }, { new: true, session }).select('+winnerParticipantId');
      if (!draw) {
        const existing = await Draw.findById(id).select('+winnerParticipantId').session(session);
        if (existing?.status === 'COMPLETED') return;
        throw new AppError(409, 'DRAW_INVALID_TRANSITION', 'Hadiah hanya dapat diselesaikan setelah reveal.');
      }
      changed = true;
      await audit(actorId, 'DRAW_COMPLETED', draw._id, requestId, { winnerParticipantId: draw.winnerParticipantId }, session);
    });
  } finally { await session.endSession(); }
  const data = await getDraw(id);
  if (changed) publishDrawUpdate('draw:completed', data);
  return data;
}

export async function cancelDraw(id, actorId, requestId, reason) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const draw = await Draw.findOneAndUpdate({ _id: id, status: { $in: ['DRAFT', 'READY'] } }, { $set: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actorId, cancellationReason: reason } }, { new: true, session });
      if (!draw) throw new AppError(409, 'DRAW_INVALID_TRANSITION', 'Undian hanya dapat dibatalkan sebelum pemenang dikunci.');
      await audit(actorId, 'DRAW_CANCELLED', draw._id, requestId, { reason }, session);
    });
  } finally { await session.endSession(); }
  const data = await getDraw(id);
  publishDrawUpdate('draw:cancelled', data);
  return data;
}

export async function stageState() {
  const draw = await Draw.findOne({ status: { $in: activeDrawStatuses } }).sort({ createdAt: -1 }).select('_id')
    ?? await Draw.findOne({ status: 'COMPLETED' }).sort({ completedAt: -1 }).select('_id');
  if (!draw) return { activeDraw: null };
  return { activeDraw: await getDraw(draw._id, { stage: true }) };
}
