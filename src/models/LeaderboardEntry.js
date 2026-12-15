import mongoose from 'mongoose';

const leaderboardEntrySchema = new mongoose.Schema({
  participantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', required: true, unique: true },
  displayName: { type: String, required: true },
  characterName: { type: String, default: '' },
  seafoodHunterScore: { type: Number, required: true, default: 0 },
  quizBattleScore: { type: Number, required: true, default: 0 },
  totalScore: { type: Number, required: true, default: 0 },
  achievedAt: { type: Date, required: true },
  sourceResults: { type: [mongoose.Schema.Types.Mixed], default: [] },
  calculatedAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

leaderboardEntrySchema.index({ totalScore: -1, quizBattleScore: -1, achievedAt: 1, participantId: 1 });
export const LeaderboardEntry = mongoose.model('LeaderboardEntry', leaderboardEntrySchema, 'leaderboardEntries');
