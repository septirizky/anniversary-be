import { AuditLog } from '../../models/AuditLog.js';
import { Draw } from '../../models/Draw.js';
import { GameResult } from '../../models/GameResult.js';
import { GameSession } from '../../models/GameSession.js';
import { Invitation } from '../../models/Invitation.js';
import { Participant } from '../../models/Participant.js';
import { QuizResult } from '../../models/QuizResult.js';
import { QuizSession } from '../../models/QuizSession.js';
import { leaderboardSnapshot, leaderboardStats } from '../leaderboard/leaderboard.service.js';

export async function getAdminOverview() {
  const [invitationGroups, participantGroups, checkedIn, gameSession, gameSessionsCompleted, gameResults, quizSession, quizSessionsCompleted, quizResults, draw, leaderboard, leaderboardSummary, activity] = await Promise.all([
    Invitation.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Participant.aggregate([{ $match: { status: 'ACTIVE' } }, { $group: { _id: null, total: { $sum: 1 }, checkedIn: { $sum: { $cond: [{ $eq: ['$checkIn.status', 'CHECKED_IN'] }, 1, 0] } } } }]),
    Participant.countDocuments({ status: 'ACTIVE', 'checkIn.status': 'CHECKED_IN' }),
    GameSession.findOne({ scope: 'EVENT', status: { $in: ['ACTIVE', 'PENDING'] } }).sort({ createdAt: -1 }).select('status openedAt startsAt endsAt participantJoinCount').lean(),
    GameSession.countDocuments({ scope: 'EVENT', status: { $in: ['COMPLETED', 'EXPIRED'] } }),
    GameResult.countDocuments({ validationStatus: 'ACCEPTED' }),
    QuizSession.findOne({ status: { $in: ['DRAFT', 'READY', 'ACTIVE', 'PAUSED'] } }).sort({ createdAt: -1 }).populate('quizId', 'title').select('status currentQuestionIndex questionIds createdAt').lean(),
    QuizSession.countDocuments({ status: 'COMPLETED' }),
    QuizResult.countDocuments(),
    Draw.findOne({}).sort({ createdAt: -1 }).select('status prizeSnapshot sequenceNumber createdAt winnerLockedAt revealedAt').lean(),
    leaderboardSnapshot(),
    leaderboardStats(),
    AuditLog.find({}).sort({ createdAt: -1 }).limit(8).select('action entityType entityId actorUserId createdAt').populate('actorUserId', 'displayName role').lean(),
  ]);
  const invitationCounts = Object.fromEntries(invitationGroups.map(({ _id, count }) => [_id, count]));
  const participantStats = participantGroups[0] || { total: 0, checkedIn: 0 };
  const topRows = leaderboard.top10.slice(0, 5).map(({ rank, displayName, characterName, totalScore, seafoodHunterScore, quizBattleScore }) => ({ rank, displayName, characterName, totalScore, seafoodHunterScore, quizBattleScore }));
  const recentActivity = activity.map((item) => ({
    action: item.action,
    entityType: item.entityType,
    entityId: item.entityId?.toString() || null,
    actorName: item.actorUserId?.displayName || 'Sistem',
    actorRole: item.actorUserId?.role || null,
    createdAt: item.createdAt,
  }));

  return {
    generatedAt: new Date().toISOString(),
    invitations: { total: Object.values(invitationCounts).reduce((sum, count) => sum + count, 0), attending: invitationCounts.ATTENDING || 0, declined: invitationCounts.DECLINED || 0, pending: invitationCounts.PENDING || 0, revoked: invitationCounts.REVOKED || 0 },
    participants: { total: participantStats.total, checkedIn, notCheckedIn: Math.max(0, participantStats.total - checkedIn) },
    games: {
      seafoodHunter: { activeSession: gameSession, completedSessions: gameSessionsCompleted, acceptedResults: gameResults },
      quiz: { activeSession: quizSession ? { id: String(quizSession._id), title: quizSession.quizId?.title || 'Quiz Battle', status: quizSession.status, currentQuestion: Math.max(0, quizSession.currentQuestionIndex + 1), questionCount: quizSession.questionIds.length } : null, completedSessions: quizSessionsCompleted, results: quizResults },
    },
    leaderboard: { top: topRows, eligibleParticipants: leaderboardSummary.eligibleParticipants, rankedParticipants: leaderboardSummary.rankedParticipants, totalPoints: leaderboardSummary.totalPoints },
    luckyDraw: draw ? { status: draw.status, prizeName: draw.prizeSnapshot?.name || '', sequenceNumber: draw.sequenceNumber, updatedAt: draw.revealedAt || draw.winnerLockedAt || draw.createdAt } : null,
    recentActivity,
  };
}
