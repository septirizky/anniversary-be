import mongoose from 'mongoose';
const drawSchema = new mongoose.Schema({
  prizeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Prize', required: true },
  prizeSnapshot: { name: { type: String, required: true }, categoryName: { type: String, required: true }, description: { type: String, default: '' } },
  sequenceNumber: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['DRAFT', 'READY', 'WINNER_LOCKED', 'REVEALED', 'COMPLETED', 'CANCELLED'], default: 'DRAFT', index: true },
  idempotencyKey: { type: String, required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', required: true },
  eligibilitySnapshotAt: { type: Date, required: true },
  eligibleCount: { type: Number, required: true, min: 0 },
  ruleVersion: { type: String, default: 'checked-in-attending-no-repeat-v1' },
  noRepeatWinners: { type: Boolean, default: true },
  selectionEligibleCount: { type: Number, default: null },
  selectionSnapshotAt: { type: Date, default: null },
  winnerParticipantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', default: null, select: false },
  winnerLockedAt: { type: Date, default: null },
  revealedAt: { type: Date, default: null },
  revealedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: null },
  completedAt: { type: Date, default: null },
  completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: null },
  prizeReceivedAt: { type: Date, default: null },
  prizeReceivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: null },
  cancelledAt: { type: Date, default: null },
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: null },
  cancellationReason: { type: String, default: '', maxlength: 300 },
}, { timestamps: true, versionKey: false });
drawSchema.index({ prizeId: 1, sequenceNumber: 1 }, { unique: true });
drawSchema.index({ createdBy: 1, idempotencyKey: 1 }, { unique: true });
// One active draw per prize. Explicit name: a plain `prizeId_1` index (from an earlier
// `index: true` on the field) used to take the default name, so this unique index was
// silently never created. Lookups by prizeId use the compound index above.
drawSchema.index({ prizeId: 1 }, { name: 'prizeId_active_unique', unique: true, partialFilterExpression: { status: { $in: ['DRAFT', 'READY', 'WINNER_LOCKED', 'REVEALED'] } } });
drawSchema.index({ winnerParticipantId: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['WINNER_LOCKED', 'REVEALED', 'COMPLETED'] }, winnerParticipantId: { $type: 'objectId' } } });
export const Draw = mongoose.model('Draw', drawSchema, 'draws');
