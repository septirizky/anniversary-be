import mongoose from 'mongoose';
const prizeCategorySchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  key: { type: String, required: true, trim: true, lowercase: true, maxlength: 100, unique: true },
  description: { type: String, default: '', maxlength: 500 },
  displayOrder: { type: Number, default: 0, min: 0 },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', required: true },
}, { timestamps: true, versionKey: false });
export const PrizeCategory = mongoose.model('PrizeCategory', prizeCategorySchema, 'prizeCategories');
