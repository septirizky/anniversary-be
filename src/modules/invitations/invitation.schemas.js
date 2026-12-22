import { z } from 'zod';
import { MAX_PARTY_SIZE } from '../../models/Invitation.js';

export const invitationIdSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
const phone = z.union([z.literal(''), z.string().trim().min(6).max(30)]);
const guestFields = {
  recipientName: z.string().trim().min(2).max(120),
  recipientPhone: phone.default(''),
  attendeeLimit: z.number().int().min(1).max(MAX_PARTY_SIZE),
  note: z.string().trim().max(200).default(''),
  sentBy: z.string().trim().max(80).default(''),
};
export const createInvitationSchema = z.object({ ...guestFields, attendeeLimit: guestFields.attendeeLimit.default(2) });
const invitationImportRowSchema = z.object(guestFields);
export const invitationBatchSchema = z.object({ invitations: z.array(invitationImportRowSchema).min(1).max(500) });
export const updateInvitationSchema = z.object({
  recipientName: z.string().trim().min(2).max(120).optional(),
  recipientPhone: phone.optional(),
  attendeeLimit: z.number().int().min(1).max(MAX_PARTY_SIZE).optional(),
  note: z.string().trim().max(200).optional(),
  sentBy: z.string().trim().max(80).optional(),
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
  // One character per invitation (shared by the whole party). Optional: one is picked if omitted.
  z.object({ response: z.literal('ATTENDING'), characterId: z.string().regex(/^[a-f\d]{24}$/i).optional(), attendees: z.array(attendeeSchema).min(1).max(MAX_PARTY_SIZE) }),
]);
