import { randomUUID } from 'node:crypto';

export function requestIdMiddleware(req, res, next) {
  const incomingRequestId = req.get('x-request-id');
  const requestId =
    incomingRequestId && /^[a-zA-Z0-9._-]{1,100}$/.test(incomingRequestId)
      ? incomingRequestId
      : randomUUID();

  req.id = requestId;
  res.setHeader('x-request-id', requestId);
  next();
}
