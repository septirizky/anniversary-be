import { AppError } from '../middleware/errorHandler.js';

export function validateRequest(schema, property = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[property]);

    if (!result.success) {
      const error = new AppError(400, 'VALIDATION_ERROR', 'Request validation failed');
      error.details = result.error.issues.map(({ path, message }) => ({
        path: path.join('.'),
        message,
      }));
      return next(error);
    }

    if (property === 'query') req.validatedQuery = result.data;
    else req[property] = result.data;
    return next();
  };
}
