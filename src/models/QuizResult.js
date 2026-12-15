import mongoose from 'mongoose';

const quizResultSchema = new mongoose.Schema({
  quizSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'QuizSession', required: true },
  participantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', required: true },
  score: { type: Number, required: true, default: 0 },
  correctCount: { type: Number, required: true, default: 0 },
  answerCount: { type: Number, required: true, default: 0 },
  finalizedAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });
quizResultSchema.index({ quizSessionId: 1, participantId: 1 }, { unique: true });
quizResultSchema.index({ quizSessionId: 1, score: -1 });
export const QuizResult = mongoose.model('QuizResult', quizResultSchema, 'quizResults');
