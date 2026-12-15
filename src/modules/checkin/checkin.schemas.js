import { z } from 'zod';

const tokenSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{40,100}$/);
const idempotencyKeySchema = z.string().uuid();

export const checkInScanSchema = z.object({ token: tokenSchema }).strict();
export const checkInConfirmSchema = z.object({ token: tokenSchema, idempotencyKey: idempotencyKeySchema }).strict();
export const manualCheckInSchema = z.object({ participantId: z.string().regex(/^[a-f\d]{24}$/i), idempotencyKey: idempotencyKeySchema }).strict();
export const manualSearchSchema = z.object({
  q: z.string().trim().min(2).max(80),
}).strict();
export const checkInDashboardSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional().default(''),
  status: z.enum(['ALL', 'CHECKED_IN', 'NOT_CHECKED_IN']).optional().default('ALL'),
}).strict();
