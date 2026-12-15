import mongoose from 'mongoose';

const stageControlSchema = new mongoose.Schema({
  scope: { type: String, enum: ['MAIN'], default: 'MAIN', unique: true },
  activeView: { type: String, enum: ['WELCOME', 'QUIZ', 'LEADERBOARD', 'LUCKY_DRAW'], default: 'WELCOME' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: null },
}, { timestamps: true, versionKey: false });

export const StageControl = mongoose.model('StageControl', stageControlSchema, 'stageControls');
