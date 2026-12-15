import mongoose from 'mongoose';
const prizeSchema = new mongoose.Schema({
  categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrizeCategory', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, default: '', maxlength: 1000 },
  quantity: { type: Number, required: true, min: 1, max: 500 },
  displayOrder: { type: Number, default: 0, min: 0 },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', required: true },
}, { timestamps: true, versionKey: false });
prizeSchema.index({ categoryId: 1, displayOrder: 1 });
export const Prize = mongoose.model('Prize', prizeSchema, 'prizes');
