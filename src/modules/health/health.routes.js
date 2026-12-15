import { Router } from 'express';
import { getDatabaseStatus } from '../../database/connect.js';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  const mongodb = getDatabaseStatus();
  const ready = mongodb === 'connected';

  res.status(ready ? 200 : 503).json({
    success: true,
    data: {
      status: ready ? 'ok' : 'degraded',
      dependencies: { mongodb },
      timestamp: new Date().toISOString(),
    },
    requestId: res.getHeader('x-request-id'),
  });
});
