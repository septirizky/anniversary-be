import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'password',
      'passwordHash',
      'sessionID',
      'sessionId',
      'token',
      'authorization',
      'cookie',
      'secret',
      'passwordConfirmation',
      'SESSION_SECRET',
      'AWS_SECRET_ACCESS_KEY',
    ],
    censor: '[REDACTED]',
  },
});
