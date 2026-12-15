import mongoose from 'mongoose';

const quizAnswerSchema = new mongoose.Schema({
  quizSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'QuizSession', required: true },
  questionId: { type: mongoose.Schema.Types.ObjectId, ref: 'QuizQuestion', required: true, index: true },
  participantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', required: true, index: true },
  eventId: { type: String, required: true },
  selectedOptionKey: { type: String, required: true, uppercase: true },
  answeredAt: { type: Date, required: true },
  responseTimeMs: { type: Number, required: true, min: 0 },
  isCorrect: { type: Boolean, required: true },
  awardedPoints: { type: Number, required: true, min: 0 },
}, { timestamps: true, versionKey: false });
quizAnswerSchema.index({ quizSessionId: 1, questionId: 1, participantId: 1 }, { unique: true });
quizAnswerSchema.index({ quizSessionId: 1, eventId: 1 }, { unique: true });
export const QuizAnswer = mongoose.model('QuizAnswer', quizAnswerSchema, 'quizAnswers');
