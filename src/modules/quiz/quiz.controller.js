import { AppError } from '../../middleware/errorHandler.js';
import { QuizQuestion } from '../../models/QuizQuestion.js';
import { AuditLog } from '../../models/AuditLog.js';
import {
  cancelQuizSession, closeQuestion, completeQuizSession, createQuestion, createQuiz, deleteQuestion, deleteQuiz,
  getSessionForOperator, listQuizzes, nextQuestion, openQuizSession, operatorQuizState, participantQuizState,
  pauseQuizSession, readyQuizSession, resumeQuizSession, stageQuizState, startQuizSession, submitAnswer, updateQuestion, updateQuiz,
} from './quiz.service.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });
export async function adminList(_req, res, next) { try { return send(res, await listQuizzes()); } catch (e) { return next(e); } }
export async function adminCreate(req, res, next) { try { return send(res, await createQuiz(req.body, req.user, req.id), 201); } catch (e) { return next(e); } }
export async function adminUpdate(req, res, next) { try { return send(res, await updateQuiz(req.params.quizId, req.body, req.user, req.id)); } catch (e) { return next(e); } }
export async function adminDelete(req, res, next) { try { return send(res, await deleteQuiz(req.params.quizId, req.user, req.id)); } catch (e) { return next(e); } }
export async function adminCreateQuestion(req, res, next) { try { return send(res, await createQuestion(req.params.quizId, req.body, req.user, req.id), 201); } catch (e) { return next(e); } }
export async function adminUpdateQuestion(req, res, next) { try { return send(res, await updateQuestion(req.params.questionId, req.body, req.user, req.id)); } catch (e) { return next(e); } }
export async function adminDeleteQuestion(req, res, next) { try { return send(res, await deleteQuestion(req.params.questionId, req.user, req.id)); } catch (e) { return next(e); } }
export async function adminReorderQuestions(req, res, next) {
  try {
    const ids = req.body.questionIds;
    const [questions, activeQuestions] = await Promise.all([
      QuizQuestion.find({ quizId: req.params.quizId, _id: { $in: ids }, isActive: true }).select('_id').lean(),
      QuizQuestion.find({ quizId: req.params.quizId, isActive: true }).select('_id').lean(),
    ]);
    if (questions.length !== ids.length || activeQuestions.length !== ids.length || new Set(ids).size !== ids.length) throw new AppError(400, 'QUESTION_ORDER_INVALID', 'Urutan harus mencakup seluruh pertanyaan aktif tanpa duplikasi.');
    const bulk = ids.map((questionId, displayOrder) => ({ updateOne: { filter: { _id: questionId, quizId: req.params.quizId }, update: { $set: { displayOrder } } } }));
    await QuizQuestion.bulkWrite(bulk);
    await AuditLog.create({ actorUserId: req.user._id, action: 'QUIZ_QUESTIONS_REORDERED', entityType: 'quiz', entityId: req.params.quizId, requestId: req.id, after: { questionCount: ids.length } });
    return send(res, await listQuizzes());
  } catch (e) { return next(e); }
}
export async function operatorState(_req, res, next) { try { return send(res, await operatorQuizState()); } catch (e) { return next(e); } }
export async function operatorOpen(req, res, next) { try { return send(res, await openQuizSession(req.body.quizId, req.user, req.id), 201); } catch (e) { return next(e); } }
async function run(req, res, next, fn) { try { return send(res, await fn(req.params.sessionId, req.user, req.id)); } catch (e) { return next(e); } }
export function operatorStart(req, res, next) { return run(req, res, next, startQuizSession); }
export function operatorReady(req, res, next) { return run(req, res, next, readyQuizSession); }
export function operatorCloseQuestion(req, res, next) { return run(req, res, next, closeQuestion); }
export function operatorNext(req, res, next) { return run(req, res, next, nextQuestion); }
export function operatorPause(req, res, next) { return run(req, res, next, pauseQuizSession); }
export function operatorResume(req, res, next) { return run(req, res, next, resumeQuizSession); }
export function operatorEnd(req, res, next) { return run(req, res, next, completeQuizSession); }
export function operatorCancel(req, res, next) { return run(req, res, next, cancelQuizSession); }
export async function operatorResults(req, res, next) {
  try {
    const session = await getSessionForOperator(req.params.sessionId);
    const { QuizResult } = await import('../../models/QuizResult.js');
    const results = await QuizResult.find({ quizSessionId: session._id }).populate('participantId', 'fullName participantCode characterId').sort({ score: -1 }).lean();
    return send(res, { session, results });
  } catch (e) { return next(e); }
}
export async function participantState(req, res, next) { try { return send(res, await participantQuizState(req.participant)); } catch (e) { return next(e); } }
export async function participantAnswer(req, res, next) { try { return send(res, await submitAnswer({ participant: req.participant, sessionId: req.params.sessionId, ...req.body })); } catch (e) { return next(e); } }
export async function stageState(_req, res, next) { try { return send(res, await stageQuizState()); } catch (e) { return next(e); } }
