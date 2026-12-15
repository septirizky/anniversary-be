import mongoose from 'mongoose';

const quizSessionSchema = new mongoose.Schema({
  quizId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz', required: true, index: true },
  status: { type: String, enum: ['DRAFT', 'READY', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'], default: 'DRAFT', index: true },
  questionIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  currentQuestionIndex: { type: Number, default: -1 },
  currentQuestionStartedAt: { type: Date, default: null },
  currentQuestionEndsAt: { type: Date, default: null },
  currentQuestionClosedAt: { type: Date, default: null },
  pausedAt: { type: Date, default: null },
  pausedRemainingMs: { type: Number, default: null },
  answerRevision: { type: Number, default: 0 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', required: true },
  operatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: null },
  completedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });
quizSessionSchema.index({ status: 1, createdAt: -1 });
quizSessionSchema.index({ status: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' }, name: 'one_active_quiz_session' });
export const QuizSession = mongoose.model('QuizSession', quizSessionSchema, 'quizSessions');
