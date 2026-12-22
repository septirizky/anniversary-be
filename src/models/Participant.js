import mongoose from 'mongoose';

const participantSchema = new mongoose.Schema({
  participantCode: { type: String, required: true, unique: true },
  invitationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invitation', required: true, index: true },
  attendeeIndex: { type: Number, required: true, min: 0, max: 9 }, // 0 = invitee, 1.. = companions
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  phone: { type: String, trim: true, maxlength: 30, default: '' },
  outlet: { type: String, trim: true, maxlength: 120, default: '' },
  department: { type: String, trim: true, maxlength: 120, default: '' },
  characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', default: null },
  photoId: { type: mongoose.Schema.Types.ObjectId, default: null },
  ticketTokenHash: { type: String, required: true, unique: true, select: false },
  participantAccessTokenHash: { type: String, required: true, unique: true, select: false },
  // Encrypted copies (see invitations/invitationLinkVault.js) so the guest's invitation link
  // can show their QR ticket and profile link again at the venue.
  ticketTokenCiphertext: { type: String, default: null, select: false },
  participantAccessTokenCiphertext: { type: String, default: null, select: false },
  status: { type: String, enum: ['ACTIVE', 'CANCELLED'], default: 'ACTIVE', index: true },
  checkIn: {
    status: { type: String, enum: ['NOT_CHECKED_IN', 'CHECKED_IN'], default: 'NOT_CHECKED_IN' },
    checkedInAt: { type: Date, default: null },
    checkedInBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
}, { timestamps: true, versionKey: false });

participantSchema.index({ invitationId: 1, attendeeIndex: 1 }, { unique: true });
participantSchema.index({ 'checkIn.status': 1 });
participantSchema.index({ fullName: 1 });
export const Participant = mongoose.model('Participant', participantSchema, 'participants');
