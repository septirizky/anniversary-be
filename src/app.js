import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { sessionMiddleware } from './config/session.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { adminUsersRouter } from './modules/staff/staff.routes.js';
import { requireAuthentication } from './modules/auth/auth.middleware.js';
import { adminCheckinDeskRouter, deskRouter } from './modules/checkin/checkinDesk.js';
import { originProtection } from './middleware/originProtection.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { healthRouter } from './modules/health/health.routes.js';
import { invitationAdminRouter, invitationPublicRouter } from './modules/invitations/invitation.routes.js';
import { participantAdminRouter, ticketPublicRouter } from './modules/participants/participant.routes.js';
import { characterPublicRouter } from './modules/characters/character.routes.js';
import { adminParticipantPhotoRouter, participantPhotoRouter } from './modules/photos/photo.routes.js';
import { checkinRouter } from './modules/checkin/checkin.routes.js';
import { seafoodHunterOperatorRouter, seafoodHunterPublicRouter } from './modules/games/seafoodHunter.routes.js';
import { adminQuizRouter, participantQuizRouter, quizOperatorRouter, stageQuizRouter } from './modules/quiz/quiz.routes.js';
import { leaderboardRouter } from './modules/leaderboard/leaderboard.routes.js';
import { adminDrawRouter, drawOperatorRouter, drawStageRouter } from './modules/draws/draw.routes.js';
import { adminDashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { stageControlRouter } from './modules/stage/stage.routes.js';
import { adminEventMediaRouter, publicEventMediaRouter } from './modules/eventMedia/eventMedia.routes.js';
import { adminEventSettingsRouter, publicEventSettingsRouter } from './modules/eventSettings/eventSettings.routes.js';

export function createApp() {
  const app = express();

  if (env.TRUST_PROXY) app.set('trust proxy', 1);

  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'data:', 'blob:', 'https:'] } } }));
  app.use(
    cors({
      origin: env.CLIENT_ORIGIN,
      credentials: true,
    }),
  );
  app.use(requestIdMiddleware);
  app.use(express.json({ limit: '1mb' }));
  app.use(sessionMiddleware);
  app.use(originProtection);
  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/admin/event-media', requireAuthentication, adminEventMediaRouter);
  app.use('/api/public/event-media', publicEventMediaRouter);
  app.use('/api/admin/event-settings', requireAuthentication, adminEventSettingsRouter);
  app.use('/api/public/event-settings', publicEventSettingsRouter);
  app.use('/api/admin/dashboard', adminDashboardRouter);
  app.use('/api/stage', stageControlRouter);
  app.use('/api/admin/users', requireAuthentication, adminUsersRouter);
  app.use('/api/admin/invitations', requireAuthentication, invitationAdminRouter);
  app.use('/api/admin/participants', requireAuthentication, adminParticipantPhotoRouter, participantAdminRouter);
  app.use('/api/checkins', requireAuthentication, checkinRouter);
  app.use('/api/admin/checkin-desks', requireAuthentication, adminCheckinDeskRouter);
  app.use('/api/desk', deskRouter);
  app.use('/api/games/seafood-hunter', seafoodHunterPublicRouter);
  app.use('/api/games/seafood-hunter/operator', requireAuthentication, seafoodHunterOperatorRouter);
  app.use('/api/admin/quizzes', adminQuizRouter);
  app.use('/api/quiz/operator', quizOperatorRouter);
  app.use('/api/quiz', participantQuizRouter);
  app.use('/api/stage/quiz', stageQuizRouter);
  app.use('/api/leaderboard', leaderboardRouter);
  app.use('/api/admin/lucky-draw', adminDrawRouter);
  app.use('/api/lucky-draw', drawOperatorRouter);
  app.use('/api/stage/lucky-draw', drawStageRouter);
  app.use('/api/participants/me', participantPhotoRouter);
  app.use('/api/invitations', invitationPublicRouter);
  app.use('/api/participants/tickets', ticketPublicRouter);
  app.use('/api/characters', characterPublicRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
