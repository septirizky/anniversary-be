import mongoose from 'mongoose';

const eventMediaSchema = new mongoose.Schema({
  bucket: { type: String, required: true, select: false },
  objectKey: { type: String, required: true, select: false },
  contentType: { type: String, required: true },
  sizeBytes: { type: Number, required: true, min: 1 },
  width: { type: Number, required: true, min: 1 },
  height: { type: Number, required: true, min: 1 },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', required: true },
}, { timestamps: true, versionKey: false });

eventMediaSchema.index({ createdAt: 1 });
export const EventMedia = mongoose.model('EventMedia', eventMediaSchema, 'event_media');
