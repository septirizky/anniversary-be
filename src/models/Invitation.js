import mongoose from 'mongoose';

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
  recipientPhone: { type: String, required: true, trim: true, maxlength: 30 },
  status: { type: String, enum: ['PENDING', 'ATTENDING', 'DECLINED', 'REVOKED'], default: 'PENDING', index: true },
  attendeeLimit: { type: Number, default: 2, min: 1, max: 2 },
  registeredParticipantCount: { type: Number, default: 0, min: 0, max: 2 },
  respondedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

invitationSchema.index({ recipientName: 1 });
invitationSchema.index({ recipientPhone: 1 });
invitationSchema.index({ shortCodeHash: 1 }, { unique: true, partialFilterExpression: { shortCodeHash: { $type: 'string' } } });
export const Invitation = mongoose.model('Invitation', invitationSchema, 'invitations');
