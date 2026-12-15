import mongoose from 'mongoose';
import { GameResult } from '../../models/GameResult.js';
import { QuizResult } from '../../models/QuizResult.js';
import { LeaderboardEntry } from '../../models/LeaderboardEntry.js';
import { Participant } from '../../models/Participant.js';
import { Invitation } from '../../models/Invitation.js';
import { Character } from '../../models/Character.js';
import { publishLeaderboardUpdate } from '../../sockets/index.js';
import { rankLeaderboard } from './leaderboard.rules.js';
import { photoUrlsFor } from '../photos/photo.service.js';
import { logger } from '../../shared/logger.js';

let rebuildPromise = null;
let refreshTimer;
let version = 0;
let lastSnapshotHash = '';
const id = (value) => String(value?._id || value);

export async function recalculateLeaderboard({ emit = true } = {}) {
  if (rebuildPromise) return rebuildPromise;
  rebuildPromise = (async () => {
    const [gameResults, quizResults] = await Promise.all([
      GameResult.find({ validationStatus: 'ACCEPTED' }).select('participantId score endedAt _id').lean(),
      QuizResult.find().select('participantId score finalizedAt _id').lean(),
    ]);
    const totals = new Map();
    // Each game counts the participant's BEST round, not the sum of all rounds, so replaying
    // ("Main lagi") can improve a score but never stacks it. Total = best Seafood + best Quiz.
    // achievedAt is when the counted scores were first reached (earlier wins a tie).
    const best = new Map();
    const addResult = (result, gameType, at) => {
      const participantId = id(result.participantId);
      const key = `${participantId}:${gameType}`;
      const timestamp = new Date(at);
      const current = best.get(key);
      if (!current || result.score > current.score || (result.score === current.score && timestamp < current.finalizedAt)) {
        best.set(key, { participantId, sourceType: gameType, sourceResultId: id(result), score: result.score, finalizedAt: timestamp });
      }
    };
    gameResults.forEach((result) => addResult(result, 'SEAFOOD_HUNTER', result.endedAt));
    quizResults.forEach((result) => addResult(result, 'QUIZ_BATTLE', result.finalizedAt));
    for (const source of best.values()) {
      const current = totals.get(source.participantId) || { participantId: source.participantId, seafoodHunterScore: 0, quizBattleScore: 0, achievedAt: new Date(0), sourceResults: [] };
      if (source.sourceType === 'SEAFOOD_HUNTER') current.seafoodHunterScore = source.score;
      else current.quizBattleScore = source.score;
      if (source.finalizedAt > current.achievedAt) current.achievedAt = source.finalizedAt;
      current.sourceResults.push({ sourceType: source.sourceType, sourceResultId: source.sourceResultId, score: source.score, finalizedAt: source.finalizedAt });
      totals.set(source.participantId, current);
    }
    const participantIds = [...totals.keys()];
    const [participants, invitations] = await Promise.all([
      Participant.find({ _id: { $in: participantIds }, status: 'ACTIVE', 'checkIn.status': 'CHECKED_IN' }).select('_id fullName invitationId characterId').lean(),
      Invitation.find({ status: 'ATTENDING' }).select('_id').lean(),
    ]);
    const attendingInvitationIds = new Set(invitations.map((row) => id(row)));
    const eligible = participants.filter((participant) => attendingInvitationIds.has(id(participant.invitationId)));
    const characterIds = eligible.map((participant) => participant.characterId);
    const characters = await Character.find({ _id: { $in: characterIds } }).select('_id name').lean();
    const characterNames = new Map(characters.map((character) => [id(character), character.name]));
    const now = new Date();
    const rows = eligible.map((participant) => {
      const total = totals.get(id(participant));
      return { ...total, displayName: participant.fullName, characterName: characterNames.get(id(participant.characterId)) || '', totalScore: total.seafoodHunterScore + total.quizBattleScore, calculatedAt: now };
    });
    const ranked = rankLeaderboard(rows);
    const hash = JSON.stringify(ranked.map(({ participantId, seafoodHunterScore, quizBattleScore, totalScore, achievedAt }) => [participantId, seafoodHunterScore, quizBattleScore, totalScore, achievedAt]));
    const mongoSession = await mongoose.startSession();
    try {
      await mongoSession.withTransaction(async () => {
        if (ranked.length) await LeaderboardEntry.bulkWrite(ranked.map((row) => ({ updateOne: { filter: { participantId: row.participantId }, update: { $set: row }, upsert: true } })), { ordered: false, session: mongoSession });
        await LeaderboardEntry.deleteMany({ participantId: { $nin: eligible.map((participant) => participant._id) } }, { session: mongoSession });
      });
    } finally { await mongoSession.endSession(); }
    if (hash !== lastSnapshotHash) {
      version += 1;
      lastSnapshotHash = hash;
      if (emit) publishLeaderboardUpdate({ version, generatedAt: now, top10: ranked.slice(0, 10).map(stageEntry) });
    }
    return { version, generatedAt: now, ranked };
  })();
  try { return await rebuildPromise; } finally { rebuildPromise = null; }
}


export function scheduleLeaderboardRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => recalculateLeaderboard().catch(() => {}), 350);
  refreshTimer.unref?.();
}

// Stage/dashboard only (staff-authenticated): the top 10 with each guest's own photo, when
// they uploaded one, as a short-lived signed thumbnail link. Without a photo the screen
// shows the character instead.
export async function leaderboardSnapshot() {
  const { version: snapshotVersion, generatedAt, ranked } = await recalculateLeaderboard();
  const top10 = ranked.slice(0, 10).map(stageEntry);
  return { version: snapshotVersion, generatedAt, top10: await withPhotos(top10), totalRanked: ranked.length };
}

async function withPhotos(rows) {
  if (!rows.length) return rows;
  try {
    const urls = await photoUrlsFor(rows.map((row) => row.participantId));
    return rows.map((row) => ({ ...row, photoUrl: urls.get(row.participantId) || null }));
  } catch (error) {
    logger.warn({ errorName: error.name }, 'Leaderboard photos unavailable; showing characters');
    return rows;
  }
}

export async function getLeaderboard({ page = 1, limit = 50, search = '' } = {}) {
  const { version: snapshotVersion, generatedAt, ranked } = await recalculateLeaderboard();
  const normalized = search.trim().toLocaleLowerCase('id-ID');
  const filtered = normalized ? ranked.filter((entry) => entry.displayName.toLocaleLowerCase('id-ID').includes(normalized)) : ranked;
  const start = (page - 1) * limit;
  return { version: snapshotVersion, generatedAt, total: filtered.length, page, limit, entries: filtered.slice(start, start + limit).map((entry) => ({ ...entry, sourceResults: entry.sourceResults })) };
}

export async function getParticipantLeaderboard(participantId, { includeSources = true } = {}) {
  const { version: snapshotVersion, generatedAt, ranked } = await recalculateLeaderboard();
  const entry = ranked.find((row) => row.participantId === id(participantId));
  return { version: snapshotVersion, generatedAt, top10: ranked.slice(0, 10).map(stageEntry), participant: entry ? { ...stageEntry(entry), ...(includeSources ? { sourceResults: entry.sourceResults } : {}) } : null };
}

export async function leaderboardStats() {
  const { version: snapshotVersion, generatedAt, ranked } = await recalculateLeaderboard();
  const attendingInvitations = await Invitation.find({ status: 'ATTENDING' }).distinct('_id');
  const participants = await Participant.countDocuments({ status: 'ACTIVE', 'checkIn.status': 'CHECKED_IN', invitationId: { $in: attendingInvitations } });
  return { version: snapshotVersion, generatedAt, eligibleParticipants: participants, rankedParticipants: ranked.length, participantsWithoutScore: Math.max(0, participants - ranked.length), seafoodHunterTotal: ranked.reduce((sum, row) => sum + row.seafoodHunterScore, 0), quizBattleTotal: ranked.reduce((sum, row) => sum + row.quizBattleScore, 0), totalPoints: ranked.reduce((sum, row) => sum + row.totalScore, 0) };
}

function stageEntry(row) { return { rank: row.rank, participantId: row.participantId, displayName: row.displayName, characterName: row.characterName, seafoodHunterScore: row.seafoodHunterScore, quizBattleScore: row.quizBattleScore, totalScore: row.totalScore }; }
