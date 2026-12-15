import mongoose from 'mongoose';

const gameScoreEventSchema = new mongoose.Schema({
  gameSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'GameSession', required: true, index: true },
  participantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', required: true, index: true },
  eventId: { type: String, required: true },
  targetId: { type: String, required: true },
  characterId: { type: String, required: true },
  nonceFingerprint: { type: String, required: true, select: false },
  status: { type: String, enum: ['ACCEPTED', 'REJECTED'], required: true, index: true },
  points: { type: Number, default: 0 },
  totalScore: { type: Number, default: null },
  reason: { type: String, default: null },
  requestId: { type: String, required: true },
  occurredAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

gameScoreEventSchema.index({ gameSessionId: 1, eventId: 1 }, { unique: true });
gameScoreEventSchema.index({ participantId: 1, createdAt: -1 });

export const GameScoreEvent = mongoose.model('GameScoreEvent', gameScoreEventSchema, 'gameScoreEvents');
