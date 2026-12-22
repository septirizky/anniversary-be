import mongoose from 'mongoose';

export const MAX_PARTY_SIZE = 10;

const invitationSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true, select: false },
  // Encrypted copy of the link token so staff can copy/export links later (see invitationLinkVault.js).
  tokenCiphertext: { type: String, default: null, select: false },
  // Short shareable link code (k7m2q9xa -> /i/k7m2q9xa). Works like the long token:
  // looked up by hash, with an encrypted copy so staff can copy/export the short link.
  shortCodeHash: { type: String, default: undefined, select: false },
  shortCodeCiphertext: { type: String, default: undefined, select: false },
  invitationCode: { type: String, required: true, unique: true },
  recipientName: { type: String, required: true, trim: true, maxlength: 120 },
  // Optional: the guest list may not have every WhatsApp number.
  recipientPhone: { type: String, trim: true, maxlength: 30, default: '' },
  // From the guest list: "Keterangan" (e.g. title / company) and who sends the invitation.
  note: { type: String, trim: true, maxlength: 200, default: '' },
  sentBy: { type: String, trim: true, maxlength: 80, default: '' },
  status: { type: String, enum: ['PENDING', 'ATTENDING', 'DECLINED', 'REVOKED'], default: 'PENDING', index: true },
  // "Jumlah" on the guest list: how many people this invitation admits (1 = invitee only).
  attendeeLimit: { type: Number, default: 2, min: 1, max: MAX_PARTY_SIZE },
  registeredParticipantCount: { type: Number, default: 0, min: 0, max: MAX_PARTY_SIZE },
  respondedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

invitationSchema.index({ recipientName: 1 });
invitationSchema.index({ recipientPhone: 1 });
invitationSchema.index({ sentBy: 1 });
invitationSchema.index({ shortCodeHash: 1 }, { unique: true, partialFilterExpression: { shortCodeHash: { $type: 'string' } } });
export const Invitation = mongoose.model('Invitation', invitationSchema, 'invitations');
