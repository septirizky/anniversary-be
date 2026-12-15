import mongoose from 'mongoose';

const characterSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, enum: ['FISH', 'CRUSTACEAN', 'MOLLUSK', 'OTHER', 'FANTASY'], required: true, index: true },
  assetKey: { type: String, default: '' },
  thumbnailKey: { type: String, default: '' },
  isEnabled: { type: Boolean, default: true, index: true },
  assignedParticipantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', default: null, index: true },
  assignedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

characterSchema.index({ category: 1, isEnabled: 1 });
export const Character = mongoose.model('Character', characterSchema, 'characters');
