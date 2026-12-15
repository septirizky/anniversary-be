import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { connectDatabase, stopDatabaseReconnect } from './database/connect.js';
import { logger } from './shared/logger.js';
import { attachSocketServer } from './sockets/index.js';
import { startPhotoCleanupWorker, stopPhotoCleanupWorker } from './modules/photos/photo.service.js';
import { expireDueGameSessions } from './modules/games/seafoodHunter.service.js';
import { expireQuizQuestionWindows } from './modules/quiz/quiz.service.js';

const app = createApp();
const httpServer = createServer(app);
attachSocketServer(httpServer);

// Declared here so shutdown() can clear them (they were scoped inside the listen callback).
let gameExpiryTimer;
let quizExpiryTimer;

httpServer.listen(env.PORT, () => {
  logger.info({ port: env.PORT, environment: env.NODE_ENV }, 'HTTP and Socket.IO server listening');
  void connectDatabase();
  startPhotoCleanupWorker();
gameExpiryTimer = setInterval(() => void expireDueGameSessions().catch((error) => logger.error({ errorName: error.name }, 'Game session expiry worker failed')), 10_000);
gameExpiryTimer.unref();
quizExpiryTimer = setInterval(() => void expireQuizQuestionWindows().catch((error) => logger.error({ errorName: error.name }, 'Quiz question expiry worker failed')), 500);
quizExpiryTimer.unref();
});

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down server');
  stopDatabaseReconnect();
  stopPhotoCleanupWorker();
  clearInterval(gameExpiryTimer);
  clearInterval(quizExpiryTimer);
  httpServer.close(async () => {
    // The session store shares Mongoose's client, so disconnecting Mongoose closes both.
    const mongoose = await import('mongoose');
    await mongoose.default.disconnect();
    process.exit(0);
  });
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
