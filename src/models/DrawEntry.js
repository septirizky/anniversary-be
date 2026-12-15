import mongoose from 'mongoose';
const drawEntrySchema = new mongoose.Schema({
  drawId: { type: mongoose.Schema.Types.ObjectId, ref: 'Draw', required: true },
  participantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', required: true },
  displayNameSnapshot: { type: String, required: true },
  characterNameSnapshot: { type: String, default: '' },
  eligibleAtLock: { type: Boolean, default: true },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });
drawEntrySchema.index({ drawId: 1, participantId: 1 }, { unique: true });
drawEntrySchema.index({ participantId: 1, createdAt: -1 });
export const DrawEntry = mongoose.model('DrawEntry', drawEntrySchema, 'drawEntries');
