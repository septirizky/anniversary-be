import { z } from 'zod';

export const invitationIdSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
export const createInvitationSchema = z.object({
  recipientName: z.string().trim().min(2).max(120),
  recipientPhone: z.string().trim().min(6).max(30),
  attendeeLimit: z.number().int().min(1).max(2).optional(),
});
const invitationImportRowSchema = z.object({
  recipientName: z.string().trim().min(2).max(120),
  recipientPhone: z.string().trim().min(6).max(30),
});
export const invitationBatchSchema = z.object({ invitations: z.array(invitationImportRowSchema).min(1).max(500) });
export const updateInvitationSchema = z.object({
  recipientName: z.string().trim().min(2).max(120).optional(),
  recipientPhone: z.string().trim().min(6).max(30).optional(),
}).refine((value) => Object.keys(value).length > 0);
// Long token (/invite/...) or short code (/i/k7m2q9xa).
export const publicTokenSchema = z.object({ token: z.string().regex(/^(?:[A-Za-z0-9_-]{40,100}|[a-z0-9]{6,16})$/) });
const attendeeSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).optional().default(''),
  outlet: z.string().trim().max(120).optional().default(''),
  department: z.string().trim().max(120).optional().default(''),
  characterId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
});
export const rsvpSchema = z.discriminatedUnion('response', [
  z.object({ response: z.literal('DECLINED'), attendees: z.array(z.never()).max(0).optional() }),
  // One character per invitation (shared by the invitee and their +1). Optional: one is picked if omitted.
  z.object({ response: z.literal('ATTENDING'), characterId: z.string().regex(/^[a-f\d]{24}$/i).optional(), attendees: z.array(attendeeSchema).min(1).max(2) }),
]);
