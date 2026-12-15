import mongoose from 'mongoose';

const gameResultSchema = new mongoose.Schema({
  gameSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'GameSession', required: true, index: true },
  eventSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'GameSession', required: true, index: true },
  participantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', required: true, index: true },
  gameType: { type: String, enum: ['SEAFOOD_HUNTER'], default: 'SEAFOOD_HUNTER' },
  score: { type: Number, required: true },
  catchCount: { type: Number, required: true },
  breakdown: { type: mongoose.Schema.Types.Mixed, default: {} },
  validationStatus: { type: String, enum: ['ACCEPTED'], default: 'ACCEPTED' },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

gameResultSchema.index({ gameSessionId: 1, participantId: 1 }, { unique: true });
gameResultSchema.index({ eventSessionId: 1, score: -1, endedAt: 1 });
export const GameResult = mongoose.model('GameResult', gameResultSchema, 'gameResults');
