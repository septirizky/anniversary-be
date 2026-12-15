import { randomBytes, randomUUID, createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { AppError } from '../../middleware/errorHandler.js';
import { AuditLog } from '../../models/AuditLog.js';
import { GameResult } from '../../models/GameResult.js';
import { GameScoreEvent } from '../../models/GameScoreEvent.js';
import { GameSession } from '../../models/GameSession.js';
import { Invitation } from '../../models/Invitation.js';
import { Participant } from '../../models/Participant.js';
import { SEAFOOD_CHARACTER_BY_ID, SEAFOOD_HUNTER_CONFIG } from './seafoodHunter.config.js';
import { publishGameUpdate } from '../../sockets/index.js';
import { scheduleLeaderboardRefresh } from '../leaderboard/leaderboard.service.js';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const targetCharacters = SEAFOOD_HUNTER_CONFIG.characters;

// Fair spawn: every player of one game round gets the SAME sequence of targets. The deck holds
// each type `weight` times (shrimp 22, fish 20, shell 15, crab 12, lobster 9, golden crab 3,
// trash 19 = 100 cards), shuffled once per round from the round's id. A player's Nth target is
// card N of that deck, so no one is dealt more high-value seafood than anyone else; only aim
// and speed make the difference. (Positions on screen are still random.)
const BASE_DECK = targetCharacters.flatMap((character) => Array.from({ length: character.weight || 1 }, () => character));
const deckCache = new Map();
function roundDeck(eventSessionId) {
  const key = String(eventSessionId);
  let deck = deckCache.get(key);
  if (!deck) {
    deck = BASE_DECK
      .map((character, index) => ({ character, order: hash(`${key}:${index}`) }))
      .sort((left, right) => left.order.localeCompare(right.order))
      .map(({ character }) => character);
    if (deckCache.size > 20) deckCache.clear();
    deckCache.set(key, deck);
  }
  return deck;
}
const deckCharacter = (eventSessionId, targetIndex) => {
  const deck = roundDeck(eventSessionId);
  return deck[targetIndex % deck.length];
};

function createTarget(endsAt, now, character) {
  const nonce = randomBytes(32).toString('base64url');
  return {
    raw: { targetId: randomUUID(), nonce, characterId: character.id, name: character.name, x: 8 + Math.random() * 84, y: 12 + Math.random() * 76, issuedAt: now },
    stored: { targetId: null, nonceHash: hash(nonce), characterId: character.id, x: 0, y: 0, status: 'ISSUED', issuedAt: now, expiresAt: endsAt },
  };
}

function setStoredTarget(stored, raw) {
  stored.targetId = raw.targetId;
  stored.x = raw.x;
  stored.y = raw.y;
  return stored;
}

function publicTarget(target) {
  return { targetId: target.targetId, nonce: target.nonce, characterId: target.characterId, name: target.name, x: target.x, y: target.y, issuedAt: target.issuedAt };
}

function serializePlayerSession(session, { includeNonces = false } = {}) {
  return {
    id: session._id.toString(), status: session.status, score: session.score, catchCount: session.catchCount,
    startsAt: session.startsAt, endsAt: session.endsAt, resultsEndsAt: session.resultsEndsAt, serverNow: new Date(), durationSeconds: session.durationSeconds,
    calibrationSeconds: SEAFOOD_HUNTER_CONFIG.calibrationSeconds, countdownSeconds: SEAFOOD_HUNTER_CONFIG.countdownSeconds,
    targets: includeNonces ? (session.targets || []).filter((target) => target.status === 'ISSUED' && target.expiresAt > new Date()).map((target) => ({
      targetId: target.targetId, characterId: target.characterId,
      nonce: target._issuedNonce,
      x: target.x, y: target.y,
    })) : undefined,
  };
}

function sessionWithIssuedTargets(session, targets) {
  const data = serializePlayerSession(session);
  data.targets = targets.map(publicTarget);
  return data;
}

async function writeAudit({ actorUserId = null, action, entityId, requestId, metadata = {} }) {
  await AuditLog.create({ actorUserId, action, entityType: 'gameSession', entityId, requestId, metadata });
}

async function createResult(session, endedAt, mongoSession) {
  const query = GameScoreEvent.aggregate([
    { $match: { gameSessionId: session._id, status: 'ACCEPTED' } },
    { $group: { _id: '$characterId', count: { $sum: 1 }, points: { $sum: '$points' } } },
  ]);
  if (mongoSession) query.session(mongoSession);
  const rows = await query;
  const breakdown = Object.fromEntries(rows.map((row) => [row._id, { count: row.count, points: row.points }]));
  // findOneAndUpdate returns one document (destructuring it as an array threw, so every
  // expiring session failed and its result was never saved).
  const result = await GameResult.findOneAndUpdate(
    { gameSessionId: session._id, participantId: session.participantId },
    { $set: {
      gameSessionId: session._id, eventSessionId: session.parentSessionId, participantId: session.participantId,
      gameType: session.gameType, score: session.score, catchCount: session.catchCount, breakdown,
      validationStatus: 'ACCEPTED', startedAt: session.startsAt, endedAt,
    } },
    { upsert: true, new: true, setDefaultsOnInsert: true, session: mongoSession },
  );
  return result;
}

async function rotateIssuedTargets(session) {
  const now = new Date();
  const liveTargets = session.targets.filter((target) => target.status === 'ISSUED' && target.expiresAt > now);
  const targets = [];
  for (const target of liveTargets) {
    const nonce = randomBytes(32).toString('base64url');
    const rotated = await GameSession.updateOne(
      { _id: session._id, status: { $in: ['PENDING', 'ACTIVE'] }, 'targets.targetId': target.targetId },
      { $set: { 'targets.$.nonceHash': hash(nonce) } },
    );
    if (rotated.modifiedCount) targets.push({ targetId: target.targetId, nonce, characterId: target.characterId, name: SEAFOOD_CHARACTER_BY_ID.get(target.characterId)?.name, x: target.x, y: target.y, issuedAt: target.issuedAt });
  }
  return targets;
}

export async function openEventSession(operator, requestId) {
  const active = await GameSession.findOne({ scope: 'EVENT', status: 'ACTIVE' }).lean();
  if (active) throw new AppError(409, 'GAME_SESSION_ALREADY_OPEN', 'Seafood Hunter sudah dibuka.');
  const now = new Date();
  try {
    const [eventSession] = await GameSession.create([{
      scope: 'EVENT', gameType: 'SEAFOOD_HUNTER', status: 'ACTIVE', openedAt: now, startsAt: now,
      configuration: { scoring: Object.fromEntries(targetCharacters.map(({ id, points }) => [id, points])), timing: { calibrationSeconds: SEAFOOD_HUNTER_CONFIG.calibrationSeconds, countdownSeconds: SEAFOOD_HUNTER_CONFIG.countdownSeconds, durationSeconds: SEAFOOD_HUNTER_CONFIG.durationSeconds, resultsSeconds: SEAFOOD_HUNTER_CONFIG.resultsSeconds }, targetRefreshMs: SEAFOOD_HUNTER_CONFIG.targetRefreshMs },
      createdBy: operator._id,
    }]);
    await writeAudit({ actorUserId: operator._id, action: 'SEAFOOD_HUNTER_SESSION_OPENED', entityId: eventSession._id, requestId });
    publishGameUpdate('game:started', { eventSessionId: eventSession.id, openedAt: eventSession.openedAt });
    return eventSession;
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, 'GAME_SESSION_ALREADY_OPEN', 'Seafood Hunter sudah dibuka.');
    throw error;
  }
}

export async function closeEventSession(operator, eventSessionId, requestId) {
  const mongoSession = await mongoose.startSession();
  let closed;
  try {
    await mongoSession.withTransaction(async () => {
      const now = new Date();
      const eventSession = await GameSession.findOneAndUpdate(
        { _id: eventSessionId, scope: 'EVENT', status: 'ACTIVE' },
        { $set: { status: 'COMPLETED', completedAt: now, endsAt: now, closedBy: operator._id } },
        { new: true, session: mongoSession },
      );
      if (!eventSession) throw new AppError(409, 'GAME_SESSION_NOT_OPEN', 'Tidak ada sesi Seafood Hunter yang sedang terbuka.');
      const players = await GameSession.find({ parentSessionId: eventSession._id, scope: 'PARTICIPANT', status: { $in: ['PENDING', 'ACTIVE'] } }).session(mongoSession);
      for (const player of players) {
        const wasActive = player.status === 'ACTIVE';
        player.status = wasActive ? 'COMPLETED' : 'EXPIRED';
        player.completedAt = now;
        if (wasActive) player.resultsEndsAt = new Date(now.getTime() + SEAFOOD_HUNTER_CONFIG.resultsSeconds * 1000);
        player.endsAt = now;
        if (!wasActive) player.resultsEndsAt = now;
        player.closedBy = operator._id;
        await player.save({ session: mongoSession });
        if (wasActive) await createResult(player, now, mongoSession);
      }
      closed = eventSession;
    });
  } finally { await mongoSession.endSession(); }
  await writeAudit({ actorUserId: operator._id, action: 'SEAFOOD_HUNTER_SESSION_CLOSED', entityId: closed._id, requestId });
  publishGameUpdate('game:finished', { eventSessionId: closed.id, endedAt: closed.completedAt });
  scheduleLeaderboardRefresh();
  return closed;
}

export async function joinGame(participant, requestId) {
  const invitation = await Invitation.findById(participant.invitationId).select('status').lean();
  if (participant.status !== 'ACTIVE' || invitation?.status !== 'ATTENDING' || participant.checkIn?.status !== 'CHECKED_IN') {
    throw new AppError(403, 'GAME_CHECKIN_REQUIRED', 'Game hanya tersedia bagi peserta yang sudah check-in.');
  }
  const eventSession = await GameSession.findOne({ scope: 'EVENT', status: 'ACTIVE' }).lean();
  if (!eventSession) throw new AppError(409, 'GAME_SESSION_NOT_RUNNING', 'Seafood Hunter belum dibuka operator.');

  const existing = await GameSession.findOne({ scope: 'PARTICIPANT', participantId: participant._id, parentSessionId: eventSession._id, status: { $in: ['PENDING', 'ACTIVE'] } }).select('+targets.nonceHash');
  if (existing && existing.endsAt > new Date()) return { session: sessionWithIssuedTargets(existing, await rotateIssuedTargets(existing)), eventSessionId: eventSession._id.toString(), resumed: true };
  if (existing?.status === 'ACTIVE') await expirePlayerSession(existing, new Date());
  if (existing?.status === 'PENDING' && existing.endsAt <= new Date()) await GameSession.updateOne({ _id: existing._id, status: 'PENDING' }, { $set: { status: 'EXPIRED', completedAt: new Date() } });

  const now = new Date();
  const startsAt = new Date(now.getTime() + (SEAFOOD_HUNTER_CONFIG.calibrationSeconds + SEAFOOD_HUNTER_CONFIG.countdownSeconds) * 1000);
  const endsAt = new Date(startsAt.getTime() + SEAFOOD_HUNTER_CONFIG.durationSeconds * 1000);
  const resultsEndsAt = new Date(endsAt.getTime() + SEAFOOD_HUNTER_CONFIG.resultsSeconds * 1000);
  const targets = Array.from({ length: SEAFOOD_HUNTER_CONFIG.targetsPerSession }, (_, index) => createTarget(endsAt, now, deckCharacter(eventSession._id, index)));
  const mongoSession = await mongoose.startSession();
  let gameSession;
  try {
    await mongoSession.withTransaction(async () => {
      const stillOpen = await GameSession.findOneAndUpdate(
        { _id: eventSession._id, scope: 'EVENT', status: 'ACTIVE' },
        { $inc: { participantJoinCount: 1 } },
        { new: true, session: mongoSession },
      );
      if (!stillOpen) throw new AppError(409, 'GAME_SESSION_NOT_RUNNING', 'Sesi permainan sudah ditutup.');
      [gameSession] = await GameSession.create([{
        scope: 'PARTICIPANT', parentSessionId: eventSession._id, participantId: participant._id,
        status: 'PENDING', openedAt: now, startsAt, endsAt, resultsEndsAt, completedAt: null,
        durationSeconds: SEAFOOD_HUNTER_CONFIG.durationSeconds, targets: targets.map(({ stored, raw }) => setStoredTarget(stored, raw)),
        configuration: { scoring: Object.fromEntries(targetCharacters.map(({ id, points }) => [id, points])), timing: { calibrationSeconds: SEAFOOD_HUNTER_CONFIG.calibrationSeconds, countdownSeconds: SEAFOOD_HUNTER_CONFIG.countdownSeconds, durationSeconds: SEAFOOD_HUNTER_CONFIG.durationSeconds, resultsSeconds: SEAFOOD_HUNTER_CONFIG.resultsSeconds }, targetRefreshMs: SEAFOOD_HUNTER_CONFIG.targetRefreshMs },
      }], { session: mongoSession });
    });
  } catch (error) {
    if (error.code === 11000) {
      const current = await GameSession.findOne({ scope: 'PARTICIPANT', participantId: participant._id, status: { $in: ['PENDING', 'ACTIVE'] } }).select('+targets.nonceHash');
      if (current) return { session: sessionWithIssuedTargets(current, await rotateIssuedTargets(current)), eventSessionId: eventSession._id.toString(), resumed: true };
      throw new AppError(409, 'GAME_SESSION_ALREADY_ACTIVE', 'Peserta sudah memiliki sesi permainan aktif.');
    }
    throw error;
  } finally { await mongoSession.endSession(); }
  await writeAudit({ action: 'SEAFOOD_HUNTER_PARTICIPANT_JOINED', entityId: gameSession._id, requestId, metadata: { participantId: String(participant._id) } });
  publishGameUpdate('game:participant-joined', { eventSessionId: eventSession._id.toString(), sessionId: gameSession.id });
  return { session: sessionWithIssuedTargets(gameSession, targets.map(({ raw }) => raw)), eventSessionId: eventSession._id.toString(), resumed: false };
}

async function activatePendingPlayerSession(session, now = new Date()) {
  if (session.status !== 'PENDING' || session.startsAt > now) return session;
  const eventSession = await GameSession.exists({ _id: session.parentSessionId, scope: 'EVENT', status: 'ACTIVE' });
  const status = eventSession ? 'ACTIVE' : 'EXPIRED';
  const updated = await GameSession.findOneAndUpdate(
    { _id: session._id, scope: 'PARTICIPANT', status: 'PENDING', startsAt: { $lte: now } },
    { $set: { status, ...(status === 'EXPIRED' ? { completedAt: now, endsAt: now, resultsEndsAt: now } : {}) } },
    { new: true },
  );
  if (updated?.status === 'ACTIVE') publishGameUpdate('game:participant-started', { eventSessionId: String(updated.parentSessionId), sessionId: String(updated._id), startsAt: updated.startsAt });
  return updated || GameSession.findById(session._id);
}

export async function getCurrentGameSession(participant) {
  let session = await GameSession.findOne({ scope: 'PARTICIPANT', participantId: participant._id, status: { $in: ['PENDING', 'ACTIVE'] } }).select('+targets.nonceHash').sort({ createdAt: -1 });
  if (!session) session = await GameSession.findOne({ scope: 'PARTICIPANT', participantId: participant._id }).sort({ createdAt: -1 });
  if (!session) return { session: null };
  const now = new Date();
  if (session.status === 'PENDING') session = await activatePendingPlayerSession(session, now);
  if (session.endsAt <= now) {
    await expirePlayerSession(session, now);
    return { session: serializePlayerSession(await GameSession.findById(session._id)), result: await GameResult.findOne({ gameSessionId: session._id }).lean(), eventSessionId: session.parentSessionId?.toString() || null };
  }
  if (session.status === 'PENDING') return { session: sessionWithIssuedTargets(session, await rotateIssuedTargets(session)), eventSessionId: session.parentSessionId?.toString() };
  if (session.status !== 'ACTIVE') return { session: serializePlayerSession(session), result: await GameResult.findOne({ gameSessionId: session._id }).lean(), eventSessionId: session.parentSessionId?.toString() };
  return { session: sessionWithIssuedTargets(session, await rotateIssuedTargets(session)), eventSessionId: session.parentSessionId?.toString() || null };
}

export async function getPlayerSession(participant, sessionId) {
  const session = await GameSession.findOne({ _id: sessionId, scope: 'PARTICIPANT', participantId: participant._id }).select('+targets.nonceHash');
  if (!session) throw new AppError(404, 'GAME_SESSION_NOT_FOUND', 'Sesi permainan tidak ditemukan.');
  if (session.status === 'PENDING') await activatePendingPlayerSession(session);
  const current = await GameSession.findById(sessionId).select('+targets.nonceHash');
  if (current.status === 'ACTIVE' && current.endsAt <= new Date()) {
    await expirePlayerSession(current, new Date());
    return { session: serializePlayerSession(await GameSession.findById(current._id)), result: await GameResult.findOne({ gameSessionId: current._id }).lean() };
  }
  return { session: sessionWithIssuedTargets(current, ['ACTIVE', 'PENDING'].includes(current.status) ? await rotateIssuedTargets(current) : []), eventSessionId: current.parentSessionId?.toString() };
}

export async function getPlayerSessionStatus(participant, sessionId) {
  let session = await GameSession.findOne({ _id: sessionId, scope: 'PARTICIPANT', participantId: participant._id });
  if (!session) throw new AppError(404, 'GAME_SESSION_NOT_FOUND', 'Sesi permainan tidak ditemukan.');
  const now = new Date();
  if (session.status === 'PENDING') session = await activatePendingPlayerSession(session, now);
  if (session.status === 'ACTIVE' && session.endsAt <= now) {
    await expirePlayerSession(session, now);
  } else if (session.status === 'ACTIVE' && !(await GameSession.exists({ _id: session.parentSessionId, scope: 'EVENT', status: 'ACTIVE' }))) {
    const mongoSession = await mongoose.startSession();
    try {
      await mongoSession.withTransaction(async () => {
        session = await GameSession.findOneAndUpdate({ _id: session._id, status: 'ACTIVE' }, { $set: { status: 'COMPLETED', completedAt: now, endsAt: now } }, { new: true, session: mongoSession });
        if (session) await createResult(session, now, mongoSession);
      });
    } finally { await mongoSession.endSession(); }
  }
  session = await GameSession.findById(sessionId);
  return { session: serializePlayerSession(session), serverNow: new Date() };
}

async function persistRejectedEvent({ participant, gameSessionId, eventId, targetId, characterId, nonce, requestId, reason, at }) {
  try {
    await GameScoreEvent.create({ gameSessionId, participantId: participant._id, eventId, targetId, characterId, nonceFingerprint: hash(nonce), status: 'REJECTED', points: 0, reason, requestId, occurredAt: at });
  } catch (error) { if (error.code !== 11000) throw error; }
  await writeAudit({ action: 'SEAFOOD_HUNTER_EVENT_REJECTED', entityId: gameSessionId, requestId, metadata: { participantId: String(participant._id), reason } });
}

export async function submitCatch({ participant, gameSessionId, eventId, targetId, nonce, characterId, requestId }) {
  const ownedSession = await GameSession.exists({ _id: gameSessionId, scope: 'PARTICIPANT', participantId: participant._id });
  if (!ownedSession) throw new AppError(404, 'GAME_SESSION_NOT_FOUND', 'Sesi permainan tidak ditemukan.');
  const duplicate = await GameScoreEvent.findOne({ gameSessionId, eventId }).lean();
  if (duplicate) throw new AppError(409, 'GAME_EVENT_DUPLICATE', 'Tangkapan ini sudah diterima atau ditolak sebelumnya.');
  const character = SEAFOOD_CHARACTER_BY_ID.get(characterId);
  const at = new Date();
  const nonceFingerprint = hash(nonce);
  if (!character) {
    await persistRejectedEvent({ participant, gameSessionId, eventId, targetId, characterId, nonce, requestId, reason: 'CHARACTER_NOT_ALLOWED', at });
    throw new AppError(422, 'GAME_RESULT_REJECTED', 'Karakter tidak termasuk konfigurasi permainan.');
  }

  const mongoSession = await mongoose.startSession();
  let accepted;
  try {
    await mongoSession.withTransaction(async () => {
      const current = await GameSession.findOne({ _id: gameSessionId, scope: 'PARTICIPANT', participantId: participant._id }).select('+targets.nonceHash').session(mongoSession);
      if (!current || current.status !== 'ACTIVE' || current.endsAt <= at) {
        throw new AppError(409, 'GAME_SESSION_NOT_RUNNING', 'Sesi permainan sudah selesai atau tidak aktif.');
      }
      const eligibleParticipant = await Participant.findOne({ _id: participant._id, status: 'ACTIVE', 'checkIn.status': 'CHECKED_IN' }).select('_id invitationId').session(mongoSession).lean();
      const invitation = await Invitation.findOne({ _id: participant.invitationId, status: 'ATTENDING' }).select('_id').session(mongoSession).lean();
      const eventSession = await GameSession.exists({ _id: current.parentSessionId, scope: 'EVENT', status: 'ACTIVE' }).session(mongoSession);
      if (!eligibleParticipant || !invitation || !eventSession) throw new AppError(409, 'GAME_SESSION_NOT_RUNNING', 'Peserta tidak lagi memenuhi syarat atau sesi telah ditutup.');
      const issuedTarget = current.targets.find((target) => target.targetId === targetId);
      if (!issuedTarget || issuedTarget.status !== 'ISSUED' || issuedTarget.expiresAt <= at || issuedTarget.nonceHash !== nonceFingerprint || issuedTarget.characterId !== characterId) {
        throw new AppError(422, 'GAME_RESULT_REJECTED', 'Target tangkapan tidak valid atau sudah kedaluwarsa.');
      }
      if (current.lastCatchAt && at.getTime() - current.lastCatchAt.getTime() < SEAFOOD_HUNTER_CONFIG.targetRefreshMs) {
        throw new AppError(429, 'GAME_EVENT_RATE_LIMITED', 'Tangkapan dikirim terlalu cepat.');
      }
      // The next card of this round's deck (see roundDeck): same order for every player.
      const replacement = createTarget(new Date(at.getTime() + SEAFOOD_HUNTER_CONFIG.durationSeconds * 1000), at, deckCharacter(current.parentSessionId, current.targets.length));
      replacement.stored = setStoredTarget(replacement.stored, replacement.raw);
      const updated = await GameSession.findOneAndUpdate(
        { _id: current._id, status: 'ACTIVE', endsAt: { $gt: at }, targets: { $elemMatch: { targetId, nonceHash: nonceFingerprint, characterId, status: 'ISSUED', expiresAt: { $gt: at } } }, $or: [{ lastCatchAt: null }, { lastCatchAt: { $lte: new Date(at.getTime() - SEAFOOD_HUNTER_CONFIG.targetRefreshMs) } }] },
        { $set: { 'targets.$.status': 'CAUGHT', lastCatchAt: at }, $inc: { score: character.points, catchCount: 1 } },
        { new: true, session: mongoSession },
      );
      if (!updated) throw new AppError(409, 'GAME_EVENT_ALREADY_PROCESSED', 'Target sudah diproses atau sesi permainan berubah.');
      // Separate update: MongoDB rejects a positional $set on targets.$ and a $push to targets
      // in the same operation ("would create a conflict at 'targets'"), which failed every catch.
      await GameSession.updateOne({ _id: updated._id }, { $push: { targets: replacement.stored } }, { session: mongoSession });
      await GameScoreEvent.create([{
        gameSessionId: updated._id, participantId: participant._id, eventId, targetId, characterId,
        nonceFingerprint, status: 'ACCEPTED', points: character.points, totalScore: updated.score,
        requestId, occurredAt: at,
      }], { session: mongoSession });
      accepted = { session: updated, character, replacement: replacement.raw };
    });
  } catch (error) {
    if (error instanceof AppError && ['GAME_RESULT_REJECTED', 'GAME_SESSION_NOT_RUNNING', 'GAME_EVENT_RATE_LIMITED', 'GAME_EVENT_ALREADY_PROCESSED'].includes(error.code)) {
      await persistRejectedEvent({ participant, gameSessionId, eventId, targetId, characterId, nonce, requestId, reason: error.code, at });
    }
    throw error;
  } finally { await mongoSession.endSession(); }
  publishGameUpdate('game:score-updated', { eventSessionId: String(accepted.session.parentSessionId), sessionId: String(accepted.session._id), score: accepted.session.score, catchCount: accepted.session.catchCount });
  return {
    accepted: true, eventId, character: { id: character.id, name: character.name }, points: character.points,
    score: accepted.session.score, catchCount: accepted.session.catchCount,
    remainingSeconds: Math.max(0, Math.ceil((accepted.session.endsAt.getTime() - Date.now()) / 1000)),
    endsAt: accepted.session.endsAt,
    serverNow: new Date(), nextTarget: publicTarget(accepted.replacement),
  };
}

async function expirePlayerSession(session, at) {
  const mongoSession = await mongoose.startSession();
  let expired;
  try {
    await mongoSession.withTransaction(async () => {
      expired = await GameSession.findOneAndUpdate({ _id: session._id, scope: 'PARTICIPANT', status: 'ACTIVE', endsAt: { $lte: at } }, { $set: { status: 'EXPIRED', completedAt: at } }, { new: true, session: mongoSession });
      if (expired) await createResult(expired, at, mongoSession);
    });
  } finally { await mongoSession.endSession(); }
  if (expired) { publishGameUpdate('game:finished', { sessionId: String(expired._id), eventSessionId: String(expired.parentSessionId), endedAt: at }); scheduleLeaderboardRefresh(); }
  return expired || session;
}

export async function expireDueGameSessions() {
  const now = new Date();
  const pending = await GameSession.find({ scope: 'PARTICIPANT', status: 'PENDING', startsAt: { $lte: now } }).limit(100).lean();
  for (const session of pending) await activatePendingPlayerSession(session, now);
  await GameSession.updateMany({ scope: 'PARTICIPANT', status: 'PENDING', endsAt: { $lte: now } }, { $set: { status: 'EXPIRED', completedAt: now } });
  const due = await GameSession.find({ scope: 'PARTICIPANT', status: 'ACTIVE', endsAt: { $lte: now } }).limit(100).lean();
  for (const session of due) await expirePlayerSession(session, new Date());
}

export async function operatorDashboard() {
  await expireDueGameSessions();
  const [eventSession, activePlayers, recentResults] = await Promise.all([
    GameSession.findOne({ scope: 'EVENT' }).sort({ createdAt: -1 }).populate('createdBy', 'displayName role').lean(),
    GameSession.find({ scope: 'PARTICIPANT', status: { $in: ['PENDING', 'ACTIVE'] } }).populate('participantId', 'participantCode fullName characterId').populate({ path: 'participantId', populate: { path: 'characterId', select: 'name code' } }).sort({ startsAt: -1 }).limit(300).lean(),
    GameResult.find().populate('participantId', 'participantCode fullName characterId').populate({ path: 'participantId', populate: { path: 'characterId', select: 'name code' } }).sort({ endedAt: -1 }).limit(300).lean(),
  ]);
  return { eventSession, activePlayers, results: recentResults };
}

export async function resultsForEventSession(eventSessionId) {
  return GameResult.find({ eventSessionId }).populate('participantId', 'participantCode fullName characterId').populate({ path: 'participantId', populate: { path: 'characterId', select: 'name code' } }).sort({ score: -1, endedAt: 1 }).limit(300).lean();
}

export async function loadPublicGameConfig() {
  const [eventSession, participantTotals] = await Promise.all([
    GameSession.findOne({ scope: 'EVENT', status: 'ACTIVE' }).select('_id status openedAt').lean(),
    Participant.countDocuments({ status: 'ACTIVE', 'checkIn.status': 'CHECKED_IN' }),
  ]);
  return { available: Boolean(eventSession), eventSessionId: eventSession?._id?.toString() || null, openedAt: eventSession?.openedAt || null, timing: { calibrationSeconds: SEAFOOD_HUNTER_CONFIG.calibrationSeconds, countdownSeconds: SEAFOOD_HUNTER_CONFIG.countdownSeconds, durationSeconds: SEAFOOD_HUNTER_CONFIG.durationSeconds, resultsSeconds: SEAFOOD_HUNTER_CONFIG.resultsSeconds }, characters: targetCharacters.map(({ id, name, points }) => ({ id, name, points })), checkedInParticipants: participantTotals };
}

export async function participantGameSummary(participant) {
  const [eventSession, latestPlayerSession, endedBefore] = await Promise.all([
    GameSession.findOne({ scope: 'EVENT', status: 'ACTIVE' }).select('_id status openedAt').lean(),
    GameSession.findOne({ scope: 'PARTICIPANT', participantId: participant._id }).sort({ createdAt: -1 }).lean(),
    GameSession.exists({ scope: 'EVENT', status: 'COMPLETED' }),
  ]);
  const checkedIn = participant.status === 'ACTIVE' && participant.checkIn?.status === 'CHECKED_IN';
  return {
    available: Boolean(eventSession) && checkedIn,
    // Why the game cannot be played right now, for the message on the phone.
    eventStatus: !checkedIn ? 'NOT_CHECKED_IN' : eventSession ? 'OPEN' : endedBefore ? 'ENDED' : 'NOT_STARTED',
    eventSessionId: eventSession?._id?.toString() || null,
    session: latestPlayerSession ? { id: latestPlayerSession._id.toString(), status: latestPlayerSession.status, score: latestPlayerSession.score, catchCount: latestPlayerSession.catchCount, startsAt: latestPlayerSession.startsAt, endsAt: latestPlayerSession.endsAt } : null,
  };
}
