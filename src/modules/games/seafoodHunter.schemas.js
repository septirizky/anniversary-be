import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');
export const gameSessionIdSchema = z.object({ id: objectId });
export const closeSessionSchema = z.object({ id: objectId });
export const catchEventSchema = z.object({
  eventId: z.string().uuid(),
  targetId: z.string().uuid(),
  nonce: z.string().min(40).max(100),
  characterId: z.enum(['SHRIMP', 'FISH', 'SHELL', 'CRAB', 'LOBSTER', 'GOLDEN_CRAB', 'TRASH']),
}).strict();
