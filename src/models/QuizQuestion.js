import mongoose from 'mongoose';

const optionSchema = new mongoose.Schema({ key: { type: String, required: true, uppercase: true }, text: { type: String, required: true, trim: true, maxlength: 300 } }, { _id: false });
const quizQuestionSchema = new mongoose.Schema({
  quizId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz', required: true, index: true },
  questionText: { type: String, required: true, trim: true, maxlength: 1000 },
  options: { type: [optionSchema], required: true, validate: (v) => v.length >= 2 && v.length <= 6 },
  correctOptionKey: { type: String, required: true, uppercase: true, select: false },
  timeLimitSeconds: { type: Number, required: true, min: 15, max: 20, default: 20 },
  points: { type: Number, required: true, min: 0, max: 10000, default: 100 },
  speedBonusMax: { type: Number, required: true, min: 0, max: 50, default: 50 },
  displayOrder: { type: Number, required: true, min: 0, default: 0 },
  isActive: { type: Boolean, default: true, index: true },
}, { timestamps: true, versionKey: false });
quizQuestionSchema.index({ quizId: 1, displayOrder: 1 });
export const QuizQuestion = mongoose.model('QuizQuestion', quizQuestionSchema, 'quizQuestions');
