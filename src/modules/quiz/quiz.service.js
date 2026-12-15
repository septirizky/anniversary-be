import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { AppError } from '../../middleware/errorHandler.js';
import { Invitation } from '../../models/Invitation.js';
import { Quiz } from '../../models/Quiz.js';
import { QuizQuestion } from '../../models/QuizQuestion.js';
import { QuizSession } from '../../models/QuizSession.js';
import { QuizAnswer } from '../../models/QuizAnswer.js';
import { QuizResult } from '../../models/QuizResult.js';
import { AuditLog } from '../../models/AuditLog.js';
import { publishQuizParticipantUpdate, publishQuizUpdate } from '../../sockets/index.js';
import { calculateQuizPoints } from './quiz.scoring.js';
import { scheduleLeaderboardRefresh } from '../leaderboard/leaderboard.service.js';

const id = (value) => String(value?._id || value);
const answerWindowMs = (question) => question.timeLimitSeconds * 1000;
export { calculateQuizPoints };
function questionPublic(question, { reveal = false } = {}) {
  if (!question) return null;
  const data = { _id: id(question), questionText: question.questionText, options: question.options, timeLimitSeconds: question.timeLimitSeconds, points: question.points, speedBonusMax: question.speedBonusMax, displayOrder: question.displayOrder };
  if (reveal) data.correctOptionKey = question.correctOptionKey;
  return data;
}
async function currentQuestion(session, now = new Date()) {
  if (session.currentQuestionIndex < 0) return null;
  const questionId = session.questionIds[session.currentQuestionIndex];
  const question = await QuizQuestion.findById(questionId).select('+correctOptionKey').lean();
  if (!question) return null;
  const closed = session.status === 'COMPLETED' || Boolean(session.currentQuestionClosedAt) || (session.status === 'ACTIVE' && Boolean(session.currentQuestionEndsAt) && now >= session.currentQuestionEndsAt);
  const answerCount = await QuizAnswer.countDocuments({ quizSessionId: session._id, questionId });
  const status = closed ? 'CLOSED' : session.status === 'PAUSED' ? 'PAUSED' : session.status === 'CANCELLED' ? 'CANCELLED' : 'ACTIVE';
  const result = { question: questionPublic(question, { reveal: closed }), questionNumber: session.currentQuestionIndex + 1, totalQuestions: session.questionIds.length, startedAt: session.currentQuestionStartedAt, endsAt: session.currentQuestionEndsAt, serverTime: now, answerCount, status };
  if (closed) result.answerDistribution = await QuizAnswer.aggregate([{ $match: { quizSessionId: session._id, questionId } }, { $group: { _id: '$selectedOptionKey', count: { $sum: 1 } } }]);
  return result;
}
export async function participantEligible(participant) {
  if (participant.status !== 'ACTIVE' || participant.checkIn?.status !== 'CHECKED_IN') throw new AppError(403, 'QUIZ_NOT_ELIGIBLE', 'Quiz hanya tersedia untuk peserta yang sudah check-in.');
  const invitation = await Invitation.findById(participant.invitationId).select('status').lean();
  if (invitation?.status !== 'ATTENDING') throw new AppError(403, 'QUIZ_NOT_ELIGIBLE', 'Quiz hanya tersedia untuk peserta yang terdaftar hadir.');
}
export async function listQuizzes({ includeArchived = true } = {}) {
  const filter = includeArchived ? {} : { status: { $ne: 'ARCHIVED' } };
  const quizzes = await Quiz.find(filter).sort({ updatedAt: -1 }).lean();
  return Promise.all(quizzes.map(async (quiz) => ({ ...quiz, questions: await QuizQuestion.find({ quizId: quiz._id }).select('+correctOptionKey').sort({ displayOrder: 1 }).lean() })));
}
export async function createQuiz(body, actor, requestId) {
  const quiz = await Quiz.create({ ...body, createdBy: actor._id, updatedBy: actor._id });
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_CREATED', entityType: 'quiz', entityId: quiz._id, requestId, after: { title: quiz.title } });
  return quiz;
}
export async function updateQuiz(quizId, body, actor, requestId) {
  const quiz = await Quiz.findByIdAndUpdate(quizId, { $set: { ...body, updatedBy: actor._id } }, { returnDocument: 'after', runValidators: true });
  if (!quiz) throw new AppError(404, 'QUIZ_NOT_FOUND', 'Quiz tidak ditemukan.');
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_UPDATED', entityType: 'quiz', entityId: quiz._id, requestId, after: { title: quiz.title, status: quiz.status } });
  return quiz;
}
export async function deleteQuiz(quizId, actor, requestId) {
  const quiz = await Quiz.findById(quizId);
  if (!quiz) throw new AppError(404, 'QUIZ_NOT_FOUND', 'Quiz tidak ditemukan.');
  const used = await QuizSession.exists({ quizId, status: { $in: ['READY', 'ACTIVE', 'PAUSED'] } });
  if (used) throw new AppError(409, 'QUIZ_IN_USE', 'Quiz sedang digunakan sesi dan tidak dapat diarsipkan.');
  quiz.status = 'ARCHIVED'; quiz.updatedBy = actor._id; await quiz.save();
  await QuizQuestion.updateMany({ quizId }, { $set: { isActive: false } });
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_ARCHIVED', entityType: 'quiz', entityId: quiz._id, requestId });
  return quiz;
}
export async function createQuestion(quizId, body, actor, requestId) {
  const quiz = await Quiz.findById(quizId);
  if (!quiz || quiz.status === 'ARCHIVED') throw new AppError(404, 'QUIZ_NOT_FOUND', 'Quiz tidak ditemukan atau sudah diarsipkan.');
  if (await QuizQuestion.exists({ quizId, displayOrder: body.displayOrder })) throw new AppError(409, 'QUESTION_ORDER_TAKEN', 'Urutan pertanyaan sudah digunakan.');
  const question = await QuizQuestion.create({ quizId, ...body });
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_QUESTION_CREATED', entityType: 'quizQuestion', entityId: question._id, requestId, after: { quizId, displayOrder: question.displayOrder } });
  return question.toObject({ getters: false });
}
export async function updateQuestion(questionId, body, actor, requestId) {
  const question = await QuizQuestion.findById(questionId).select('+correctOptionKey');
  if (!question) throw new AppError(404, 'QUESTION_NOT_FOUND', 'Pertanyaan tidak ditemukan.');
  if (await QuizSession.exists({ questionIds: question._id, status: { $in: ['READY', 'ACTIVE', 'PAUSED'] } })) throw new AppError(409, 'QUESTION_IN_USE', 'Pertanyaan yang sudah dipilih sesi tidak dapat diubah sebelum sesi berakhir.');
  const nextOptions = body.options || question.options;
  const nextCorrectKey = body.correctOptionKey || question.correctOptionKey;
  if (new Set(nextOptions.map((option) => option.key)).size !== nextOptions.length || !nextOptions.some((option) => option.key === nextCorrectKey)) throw new AppError(400, 'QUESTION_ANSWER_OPTION_INVALID', 'Pilihan harus unik dan jawaban benar harus tersedia.');
  if (body.displayOrder !== undefined && body.displayOrder !== question.displayOrder && await QuizQuestion.exists({ quizId: question.quizId, displayOrder: body.displayOrder })) throw new AppError(409, 'QUESTION_ORDER_TAKEN', 'Urutan pertanyaan sudah digunakan.');
  Object.assign(question, body); await question.save();
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_QUESTION_UPDATED', entityType: 'quizQuestion', entityId: question._id, requestId, after: { displayOrder: question.displayOrder, isActive: question.isActive } });
  return question.toObject({ getters: false });
}
export async function deleteQuestion(questionId, actor, requestId) {
  const question = await QuizQuestion.findById(questionId);
  if (!question) throw new AppError(404, 'QUESTION_NOT_FOUND', 'Pertanyaan tidak ditemukan.');
  const inSession = await QuizSession.exists({ questionIds: question._id, status: { $in: ['READY', 'ACTIVE', 'PAUSED'] } });
  if (inSession) throw new AppError(409, 'QUESTION_IN_USE', 'Pertanyaan sedang digunakan sesi; nonaktifkan setelah sesi selesai.');
  question.isActive = false; await question.save();
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_QUESTION_DEACTIVATED', entityType: 'quizQuestion', entityId: question._id, requestId });
  return question;
}
export async function openQuizSession(quizId, actor, requestId) {
  const quiz = await Quiz.findOne({ _id: quizId, status: 'ACTIVE' });
  if (!quiz) throw new AppError(404, 'QUIZ_NOT_FOUND', 'Quiz aktif tidak ditemukan.');
  const questions = await QuizQuestion.find({ quizId, isActive: true }).sort({ displayOrder: 1 }).lean();
  if (questions.length < 1) throw new AppError(409, 'QUIZ_EMPTY', 'Tambahkan minimal satu pertanyaan aktif sebelum membuka sesi.');
  if (questions.length > 10) throw new AppError(409, 'QUIZ_TOO_LONG', 'Satu sesi mendukung maksimal 10 pertanyaan.');
  const session = await QuizSession.create({ quizId, questionIds: questions.map((q) => q._id), createdBy: actor._id, operatedBy: actor._id, status: 'DRAFT' });
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_SESSION_CREATED', entityType: 'quizSession', entityId: session._id, requestId, after: { quizId, questionCount: questions.length } });
  publishQuizUpdate('quiz:session', await stageSnapshot(session));
  return session;
}
export async function readyQuizSession(sessionId, actor, requestId) {
  const session = await QuizSession.findOneAndUpdate({ _id: sessionId, status: 'DRAFT' }, { $set: { status: 'READY', operatedBy: actor._id } }, { returnDocument: 'after' });
  if (!session) throw new AppError(409, 'QUIZ_SESSION_NOT_DRAFT', 'Sesi quiz tidak dalam status Draft.');
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_SESSION_READY', entityType: 'quizSession', entityId: session._id, requestId });
  await publishSession('quiz:session', session); return session;
}
export async function startQuizSession(sessionId, actor, requestId) {
  if (await QuizSession.exists({ status: 'ACTIVE', _id: { $ne: sessionId } })) throw new AppError(409, 'QUIZ_SESSION_ALREADY_ACTIVE', 'Sesi quiz lain sedang aktif.');
  const session = await QuizSession.findOneAndUpdate({ _id: sessionId, status: 'READY' }, { $set: { status: 'ACTIVE', currentQuestionIndex: 0, currentQuestionStartedAt: new Date(), currentQuestionEndsAt: null, currentQuestionClosedAt: null, operatedBy: actor._id } }, { returnDocument: 'after' });
  if (!session) throw new AppError(409, 'QUIZ_SESSION_NOT_READY', 'Sesi quiz tidak dalam status Ready.');
  const question = await QuizQuestion.findById(session.questionIds[0]).lean();
  session.currentQuestionEndsAt = new Date(session.currentQuestionStartedAt.getTime() + answerWindowMs(question)); await session.save();
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_SESSION_STARTED', entityType: 'quizSession', entityId: session._id, requestId });
  await publishSession('quiz:question', session);
  return session;
}
async function finalizeQuestionWindow(session, now = new Date()) {
  if (session.status !== 'ACTIVE' || !session.currentQuestionEndsAt || now < session.currentQuestionEndsAt) return false;
  const question = await QuizQuestion.findById(session.questionIds[session.currentQuestionIndex]).select('+correctOptionKey').lean();
  const closed = await QuizSession.findOneAndUpdate({ _id: session._id, status: 'ACTIVE', currentQuestionIndex: session.currentQuestionIndex, currentQuestionClosedAt: null, currentQuestionEndsAt: { $lte: now } }, { $set: { currentQuestionClosedAt: now } }, { returnDocument: 'after' });
  if (!closed) return false;
  session.currentQuestionClosedAt = closed.currentQuestionClosedAt;
  const snapshot = await stageSnapshot(session);
  snapshot.current = { ...snapshot.current, status: 'CLOSED', question: questionPublic(question, { reveal: true }) };
  publishQuizUpdate('quiz:question-closed', snapshot);
  await publishParticipantResults(session._id, session.questionIds[session.currentQuestionIndex], question);
  return true;
}
async function publishParticipantResults(sessionId, questionId, question) {
  const answers = await QuizAnswer.find({ quizSessionId: sessionId, questionId }).select('participantId selectedOptionKey answeredAt isCorrect awardedPoints').lean();
  for (const answer of answers) publishQuizParticipantUpdate(answer.participantId, 'quiz:answer-result', { sessionId: id(sessionId), questionId: id(questionId), selectedOptionKey: answer.selectedOptionKey, correctOptionKey: question.correctOptionKey, answeredAt: answer.answeredAt, isCorrect: answer.isCorrect, scoreAwarded: answer.awardedPoints });
}
async function stageSnapshot(session) {
  const fresh = await QuizSession.findById(session._id).lean();
  const now = new Date();
  const current = await currentQuestion(fresh, now);
  const quiz = await Quiz.findById(fresh.quizId).select('title').lean();
  return { sessionId: id(fresh), quizTitle: quiz?.title, status: fresh.status, currentQuestionIndex: fresh.currentQuestionIndex, questionCount: fresh.questionIds.length, current, serverTime: now };
}
async function publishSession(eventName, session) {
  const snapshot = await stageSnapshot(session);
  publishQuizUpdate(eventName, snapshot);
}
export async function closeQuestion(sessionId, actor, requestId) {
  const session = await QuizSession.findById(sessionId);
  if (!session || session.status !== 'ACTIVE') throw new AppError(409, 'QUIZ_SESSION_NOT_ACTIVE', 'Sesi quiz tidak aktif.');
  if (session.currentQuestionIndex < 0) throw new AppError(409, 'QUIZ_QUESTION_NOT_STARTED', 'Belum ada pertanyaan yang dimulai.');
  const question = await QuizQuestion.findById(session.questionIds[session.currentQuestionIndex]).select('+correctOptionKey').lean();
  if (!question) throw new AppError(404, 'QUESTION_NOT_FOUND', 'Pertanyaan aktif tidak ditemukan.');
  if (session.currentQuestionClosedAt) return session;
  const now = new Date(); session.currentQuestionEndsAt = now; session.currentQuestionClosedAt = now; session.operatedBy = actor._id; await session.save();
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_QUESTION_CLOSED', entityType: 'quizSession', entityId: session._id, requestId, after: { questionId: question._id } });
  await publishSession('quiz:question-closed', session);
  await publishParticipantResults(session._id, question._id, question);
  return session;
}
export async function nextQuestion(sessionId, actor, requestId) {
  const session = await QuizSession.findById(sessionId);
  if (!session || session.status !== 'ACTIVE') throw new AppError(409, 'QUIZ_SESSION_NOT_ACTIVE', 'Sesi quiz tidak aktif.');
  if (!session.currentQuestionClosedAt && session.currentQuestionEndsAt && new Date() < session.currentQuestionEndsAt) await closeQuestion(sessionId, actor, requestId);
  else if (!session.currentQuestionClosedAt) await finalizeQuestionWindow(session, new Date());
  const nextIndex = session.currentQuestionIndex + 1;
  if (nextIndex >= session.questionIds.length) return completeQuizSession(sessionId, actor, requestId);
  const next = await QuizQuestion.findById(session.questionIds[nextIndex]).lean();
  const now = new Date();
  const updated = await QuizSession.findOneAndUpdate({ _id: sessionId, status: 'ACTIVE', currentQuestionIndex: session.currentQuestionIndex }, { $set: { currentQuestionIndex: nextIndex, currentQuestionStartedAt: now, currentQuestionEndsAt: new Date(now.getTime() + answerWindowMs(next)), currentQuestionClosedAt: null, operatedBy: actor._id } }, { returnDocument: 'after' });
  if (!updated) throw new AppError(409, 'QUIZ_SESSION_CONFLICT', 'Status sesi berubah. Muat ulang panel operator.');
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_NEXT_QUESTION', entityType: 'quizSession', entityId: updated._id, requestId, after: { questionIndex: nextIndex } });
  await publishSession('quiz:question', updated);
  return updated;
}
export async function pauseQuizSession(sessionId, actor, requestId) {
  const session = await QuizSession.findOne({ _id: sessionId, status: 'ACTIVE' });
  if (!session) throw new AppError(409, 'QUIZ_SESSION_NOT_ACTIVE', 'Sesi quiz tidak aktif.');
  const now = new Date();
  if (session.currentQuestionEndsAt && now >= session.currentQuestionEndsAt) await finalizeQuestionWindow(session, now);
  session.pausedRemainingMs = Math.max(0, (session.currentQuestionEndsAt?.getTime() || now.getTime()) - now.getTime());
  session.pausedAt = now; session.status = 'PAUSED'; session.currentQuestionEndsAt = null; session.operatedBy = actor._id; await session.save();
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_SESSION_PAUSED', entityType: 'quizSession', entityId: session._id, requestId });
  await publishSession('quiz:paused', session); return session;
}
export async function resumeQuizSession(sessionId, actor, requestId) {
  if (await QuizSession.exists({ status: 'ACTIVE', _id: { $ne: sessionId } })) throw new AppError(409, 'QUIZ_SESSION_ALREADY_ACTIVE', 'Sesi quiz lain sedang aktif.');
  const session = await QuizSession.findOne({ _id: sessionId, status: 'PAUSED' });
  if (!session) throw new AppError(409, 'QUIZ_SESSION_NOT_PAUSED', 'Sesi quiz tidak sedang dijeda.');
  const now = new Date(); session.status = 'ACTIVE'; session.currentQuestionStartedAt = new Date(now.getTime() - (await QuizQuestion.findById(session.questionIds[session.currentQuestionIndex]).lean()).timeLimitSeconds * 1000 + session.pausedRemainingMs); session.currentQuestionEndsAt = new Date(now.getTime() + session.pausedRemainingMs); if (session.pausedRemainingMs > 0) session.currentQuestionClosedAt = null; session.pausedAt = null; session.operatedBy = actor._id; await session.save();
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_SESSION_RESUMED', entityType: 'quizSession', entityId: session._id, requestId });
  await publishSession('quiz:question', session); return session;
}
export async function completeQuizSession(sessionId, actor, requestId) {
  const session = await QuizSession.findOne({ _id: sessionId, status: { $in: ['ACTIVE', 'PAUSED'] } });
  if (!session) throw new AppError(409, 'QUIZ_SESSION_NOT_ACTIVE', 'Sesi quiz tidak dapat diakhiri.');
  const now = new Date();
  if (session.currentQuestionIndex >= 0 && !session.currentQuestionClosedAt && session.currentQuestionEndsAt && now < session.currentQuestionEndsAt) await closeQuestion(sessionId, actor, requestId);
  else if (session.currentQuestionIndex >= 0 && !session.currentQuestionClosedAt) await finalizeQuestionWindow(session, now);
  session.status = 'COMPLETED'; session.completedAt = now; session.currentQuestionEndsAt ||= now; session.currentQuestionClosedAt ||= now; session.operatedBy = actor._id; await session.save();
  const aggregates = await QuizAnswer.aggregate([{ $match: { quizSessionId: session._id } }, { $group: { _id: '$participantId', score: { $sum: '$awardedPoints' }, correctCount: { $sum: { $cond: ['$isCorrect', 1, 0] } }, answerCount: { $sum: 1 } } }]);
  if (aggregates.length) await QuizResult.bulkWrite(aggregates.map((row) => ({ updateOne: { filter: { quizSessionId: session._id, participantId: row._id }, update: { $set: { score: row.score, correctCount: row.correctCount, answerCount: row.answerCount, finalizedAt: now } }, upsert: true } })));
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_SESSION_COMPLETED', entityType: 'quizSession', entityId: session._id, requestId });
  await publishSession('quiz:finished', session); scheduleLeaderboardRefresh(); return session;
}
export async function cancelQuizSession(sessionId, actor, requestId) {
  const session = await QuizSession.findOneAndUpdate({ _id: sessionId, status: { $in: ['DRAFT', 'READY', 'PAUSED'] } }, { $set: { status: 'CANCELLED', completedAt: new Date(), currentQuestionEndsAt: new Date(), operatedBy: actor._id } }, { returnDocument: 'after' });
  if (!session) throw new AppError(409, 'QUIZ_SESSION_CANNOT_CANCEL', 'Sesi aktif hanya dapat diselesaikan, tidak dibatalkan.');
  await AuditLog.create({ actorUserId: actor._id, action: 'QUIZ_SESSION_CANCELLED', entityType: 'quizSession', entityId: session._id, requestId });
  await publishSession('quiz:finished', session); return session;
}
export async function submitAnswer({ participant, sessionId, eventId, selectedOptionKey }) {
  await participantEligible(participant);
  let answer; let sessionSnapshot; let late = false; let questionId;
  const transaction = await mongoose.startSession();
  try {
    await transaction.withTransaction(async () => {
      const now = new Date();
      const session = await QuizSession.findOneAndUpdate({ _id: sessionId, status: 'ACTIVE', currentQuestionStartedAt: { $lte: now }, currentQuestionEndsAt: { $gt: now } }, { $inc: { answerRevision: 1 } }, { returnDocument: 'after', session: transaction });
      if (!session) { late = true; return; }
      questionId = session.questionIds[session.currentQuestionIndex]; sessionSnapshot = session;
      const question = await QuizQuestion.findById(questionId).select('+correctOptionKey').session(transaction).lean();
      if (!question || !question.options.some((o) => o.key === selectedOptionKey)) throw new AppError(400, 'QUIZ_OPTION_INVALID', 'Pilihan jawaban tidak tersedia.');
      const elapsed = Math.max(0, now.getTime() - session.currentQuestionStartedAt.getTime());
      const isCorrect = question.correctOptionKey === selectedOptionKey;
      const awardedPoints = calculateQuizPoints({ correct: isCorrect, elapsedMs: elapsed, timeLimitSeconds: question.timeLimitSeconds, basePoints: question.points, speedBonusMax: question.speedBonusMax });
      [answer] = await QuizAnswer.create([{ quizSessionId: session._id, questionId, participantId: participant._id, eventId, selectedOptionKey, answeredAt: now, responseTimeMs: elapsed, isCorrect, awardedPoints }], { session: transaction });
    });
    if (late) {
      const session = await QuizSession.findById(sessionId);
      if (session?.status === 'ACTIVE' && session.currentQuestionEndsAt && new Date() >= session.currentQuestionEndsAt) await finalizeQuestionWindow(session, new Date());
      throw new AppError(409, 'QUIZ_ANSWER_LATE', 'Waktu menjawab pertanyaan ini sudah habis.');
    }
    const answerCount = await QuizAnswer.countDocuments({ quizSessionId: sessionSnapshot._id, questionId });
    publishQuizUpdate('quiz:answer-count', { sessionId: id(sessionSnapshot), questionId: id(questionId), answerCount });
    return { accepted: true, answeredAt: answer.answeredAt, message: 'Jawaban diterima. Hasil muncul setelah pertanyaan ditutup.', eventReceipt: { sessionId: id(sessionSnapshot), participantId: id(participant), questionId: id(questionId), receivedAt: answer.answeredAt, accepted: true } };
  } catch (error) {
    if (error?.code === 11000) throw new AppError(409, 'QUIZ_ANSWER_DUPLICATE', 'Jawaban untuk pertanyaan ini sudah diterima.');
    throw error;
  } finally { await transaction.endSession(); }
}
export async function participantQuizState(participant) {
  await participantEligible(participant);
  const session = await QuizSession.findOne({ status: { $in: ['DRAFT', 'READY', 'ACTIVE', 'PAUSED'] } }).sort({ createdAt: -1 }) || await QuizSession.findOne({ status: { $in: ['COMPLETED', 'CANCELLED'] } }).sort({ createdAt: -1 });
  if (!session) return { available: false, status: 'IDLE', serverTime: new Date() };
  if (['DRAFT', 'READY'].includes(session.status)) return { available: true, sessionId: id(session), status: session.status, current: null, serverTime: new Date() };
  // Finished: the phone shows a closing screen with the guest's own result, not the last question.
  if (session.status === 'COMPLETED') {
    const result = await QuizResult.findOne({ quizSessionId: session._id, participantId: participant._id }).select('score correctCount').lean();
    return { available: true, sessionId: id(session), status: session.status, current: null, questionCount: session.questionIds.length, result: result ? { score: result.score, correctCount: result.correctCount } : null, serverTime: new Date() };
  }
  const current = await currentQuestion(session, new Date());
  const priorAnswer = current?.question ? await QuizAnswer.findOne({ quizSessionId: session._id, questionId: current.question._id, participantId: participant._id }).select('selectedOptionKey answeredAt awardedPoints isCorrect').lean() : null;
  const isClosed = current?.status === 'CLOSED';
  return { available: true, sessionId: id(session), status: session.status, current: current ? { ...current, question: current.question && { _id: current.question._id, questionText: current.question.questionText, options: current.question.options, timeLimitSeconds: current.question.timeLimitSeconds }, answer: priorAnswer ? { accepted: true, selectedOptionKey: priorAnswer.selectedOptionKey, answeredAt: priorAnswer.answeredAt, ...(isClosed ? { isCorrect: priorAnswer.isCorrect, scoreAwarded: priorAnswer.awardedPoints } : {}) } : null } : null, serverTime: new Date() };
}
export async function stageQuizState() {
  const session = await QuizSession.findOne({ status: { $in: ['DRAFT', 'READY', 'ACTIVE', 'PAUSED'] } }).sort({ createdAt: -1 }) || await QuizSession.findOne({ status: { $in: ['COMPLETED', 'CANCELLED'] } }).sort({ createdAt: -1 });
  return session ? stageSnapshot(session) : { status: 'IDLE', serverTime: new Date() };
}
export async function operatorQuizState() {
  const [quizzes, activeSession] = await Promise.all([listQuizzes({ includeArchived: false }), QuizSession.findOne({ status: { $in: ['DRAFT', 'READY', 'ACTIVE', 'PAUSED'] } }).sort({ createdAt: -1 }).lean()]);
  const session = activeSession || await QuizSession.findOne({ status: { $in: ['COMPLETED', 'CANCELLED'] } }).sort({ createdAt: -1 }).lean();
  const current = session ? await stageSnapshot(session) : null;
  const results = session && ['COMPLETED', 'CANCELLED'].includes(session.status) ? await QuizResult.find({ quizSessionId: session._id }).populate('participantId', 'fullName participantCode').sort({ score: -1 }).lean() : [];
  return { quizzes: quizzes.map(({ _id, title, status, questions }) => ({ _id, title, status, questionCount: questions.filter((q) => q.isActive).length })), session, current, results };
}
export async function expireQuizQuestionWindows() {
  const due = await QuizSession.find({ status: 'ACTIVE', currentQuestionClosedAt: null, currentQuestionEndsAt: { $lte: new Date() } }).select('_id currentQuestionEndsAt');
  for (const session of due) await finalizeQuestionWindow(session, new Date());
}
export async function getSessionForOperator(sessionId) {
  const session = await QuizSession.findById(sessionId).lean();
  if (!session) throw new AppError(404, 'QUIZ_SESSION_NOT_FOUND', 'Sesi quiz tidak ditemukan.');
  return session;
}
export const newQuizEventId = () => randomUUID();
