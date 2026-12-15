import { logger } from '../shared/logger.js';

export class AppError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function notFoundHandler(req, res, next) {
  next(new AppError(404, 'NOT_FOUND', 'The requested resource was not found'));
}

export function errorHandler(error, req, res, _next) {
  const statusCode = Number.isInteger(error.statusCode)
    ? error.statusCode
    : Number.isInteger(error.status)
      ? error.status
      : 500;
  const code = typeof error.code === 'string' ? error.code : 'INTERNAL_SERVER_ERROR';
  const isClientError = statusCode >= 400 && statusCode < 500;
  // AppError messages are written for users; other 5xx details stay hidden.
  const message = isClientError || error instanceof AppError ? error.message : 'An unexpected error occurred';

  logger.error(
    {
      requestId: req.id,
      statusCode,
      code,
      errorName: statusCode >= 500 ? error.name : undefined,
      // Unexpected server errors: keep the cause in the server log (never sent to clients).
      ...(statusCode >= 500 && !(error instanceof AppError) ? { errorMessage: String(error.message || '').slice(0, 500), stack: String(error.stack || '').split('\n').slice(0, 6).join(' | '), path: req.originalUrl?.split('?')[0], method: req.method } : {}),
    },
    'Request failed',
  );

  res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      ...(Array.isArray(error.details) ? { details: error.details } : {}),
    },
    requestId: req.id,
  });
}
