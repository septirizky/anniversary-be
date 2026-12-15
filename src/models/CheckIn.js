import mongoose from 'mongoose';

const checkInSchema = new mongoose.Schema({
  participantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', default: null },
  operatorId: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', required: true },
  result: { type: String, enum: ['SUCCESS', 'ALREADY_CHECKED_IN', 'INVALID', 'CANCELLED', 'RSVP_NOT_ATTENDING'], required: true },
  checkedInAt: { type: Date, default: null },
  source: { type: String, enum: ['QR_SCAN', 'MANUAL_SEARCH'], required: true },
  requestId: { type: String, required: true },
  idempotencyKey: { type: String, required: true },
  requestFingerprint: { type: String, required: true, select: false },
}, { timestamps: true, versionKey: false });

checkInSchema.index({ participantId: 1, createdAt: -1 });
checkInSchema.index({ operatorId: 1, createdAt: -1 });
checkInSchema.index({ operatorId: 1, idempotencyKey: 1 }, { unique: true });
checkInSchema.index({ participantId: 1 }, { unique: true, partialFilterExpression: { result: 'SUCCESS' } });

export const CheckIn = mongoose.model('CheckIn', checkInSchema, 'checkins');
