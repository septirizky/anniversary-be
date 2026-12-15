import mongoose from 'mongoose';

const quizSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  status: { type: String, enum: ['DRAFT', 'ACTIVE', 'ARCHIVED'], default: 'DRAFT', index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', required: true },
}, { timestamps: true, versionKey: false });

export const Quiz = mongoose.model('Quiz', quizSchema, 'quizzes');
