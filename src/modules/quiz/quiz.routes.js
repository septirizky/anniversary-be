import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAuthentication } from '../auth/auth.middleware.js';
import { requireParticipantAccess } from '../participants/participantAccess.middleware.js';
import { requirePermission, staffPermissions } from '../staff/staff.routes.js';
import { validateRequest } from '../../shared/validateRequest.js';
import { answerSchema, createQuestionSchema, createQuizSchema, createSessionSchema, questionIdSchema, quizIdSchema, reorderQuestionsSchema, sessionIdSchema, updateQuestionSchema, updateQuizSchema } from './quiz.schemas.js';
import {
  adminCreate, adminCreateQuestion, adminDelete, adminDeleteQuestion, adminList, adminReorderQuestions, adminUpdate, adminUpdateQuestion,
  operatorCancel, operatorCloseQuestion, operatorEnd, operatorNext, operatorOpen, operatorPause, operatorReady, operatorResume, operatorResults, operatorStart, operatorState,
  participantAnswer, participantState, stageState,
} from './quiz.controller.js';

export const adminQuizRouter = Router();
adminQuizRouter.use(requireAuthentication, requirePermission(staffPermissions.QUIZ_CONTENT_MANAGE));
adminQuizRouter.get('/', adminList);
adminQuizRouter.post('/', validateRequest(createQuizSchema), adminCreate);
adminQuizRouter.patch('/:quizId', validateRequest(quizIdSchema, 'params'), validateRequest(updateQuizSchema), adminUpdate);
adminQuizRouter.delete('/:quizId', validateRequest(quizIdSchema, 'params'), adminDelete);
adminQuizRouter.post('/:quizId/questions', validateRequest(quizIdSchema, 'params'), validateRequest(createQuestionSchema), adminCreateQuestion);
adminQuizRouter.put('/:quizId/questions/order', validateRequest(quizIdSchema, 'params'), validateRequest(reorderQuestionsSchema), adminReorderQuestions);
adminQuizRouter.patch('/questions/:questionId', validateRequest(questionIdSchema, 'params'), validateRequest(updateQuestionSchema), adminUpdateQuestion);
adminQuizRouter.delete('/questions/:questionId', validateRequest(questionIdSchema, 'params'), adminDeleteQuestion);

export const quizOperatorRouter = Router();
quizOperatorRouter.use(requireAuthentication, requirePermission(staffPermissions.GAMES_OPERATE));
quizOperatorRouter.get('/state', operatorState);
quizOperatorRouter.post('/sessions', validateRequest(createSessionSchema), operatorOpen);
quizOperatorRouter.get('/sessions/:sessionId/results', validateRequest(sessionIdSchema, 'params'), operatorResults);
quizOperatorRouter.post('/sessions/:sessionId/start', validateRequest(sessionIdSchema, 'params'), operatorStart);
quizOperatorRouter.post('/sessions/:sessionId/ready', validateRequest(sessionIdSchema, 'params'), operatorReady);
quizOperatorRouter.post('/sessions/:sessionId/close-question', validateRequest(sessionIdSchema, 'params'), operatorCloseQuestion);
quizOperatorRouter.post('/sessions/:sessionId/next', validateRequest(sessionIdSchema, 'params'), operatorNext);
quizOperatorRouter.post('/sessions/:sessionId/pause', validateRequest(sessionIdSchema, 'params'), operatorPause);
quizOperatorRouter.post('/sessions/:sessionId/resume', validateRequest(sessionIdSchema, 'params'), operatorResume);
quizOperatorRouter.post('/sessions/:sessionId/end', validateRequest(sessionIdSchema, 'params'), operatorEnd);
quizOperatorRouter.post('/sessions/:sessionId/cancel', validateRequest(sessionIdSchema, 'params'), operatorCancel);

export const participantQuizRouter = Router();
participantQuizRouter.use(requireParticipantAccess);
participantQuizRouter.get('/state', participantState);
const quizAnswerRateLimit = rateLimit({ windowMs: 60_000, limit: 20, keyGenerator: (req) => String(req.participant._id), standardHeaders: 'draft-8', legacyHeaders: false });
participantQuizRouter.post('/sessions/:sessionId/answers', quizAnswerRateLimit, validateRequest(sessionIdSchema, 'params'), validateRequest(answerSchema), participantAnswer);

export const stageQuizRouter = Router();
stageQuizRouter.use(requireAuthentication, requirePermission(staffPermissions.STAGE_OPERATE));
stageQuizRouter.get('/state', stageState);
