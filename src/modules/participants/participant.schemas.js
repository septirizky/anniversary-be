import { z } from 'zod';
export const participantIdSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
export const participantCharacterSchema = z.object({ characterId: z.string().regex(/^[a-f\d]{24}$/i) });
