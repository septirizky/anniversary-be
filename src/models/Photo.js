import mongoose from 'mongoose';

const photoSchema = new mongoose.Schema({
  participantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', required: true },
  bucket: { type: String, required: true, select: false },
  objectKey: { type: String, required: true, select: false },
  contentType: { type: String, required: true },
  sizeBytes: { type: Number, required: true, min: 1 },
  width: { type: Number, required: true, min: 1 },
  height: { type: Number, required: true, min: 1 },
  thumbnailObjectKey: { type: String, required: true, select: false },
  thumbnailSizeBytes: { type: Number, required: true, min: 1 },
  // WebP when processed by sharp; the original type on the dependency-free fallback path.
  thumbnailContentType: { type: String, default: 'image/webp' },
  status: { type: String, enum: ['UPLOADING', 'ACTIVE', 'DELETE_PENDING', 'REJECTED', 'DELETED'], default: 'UPLOADING', index: true },
  consentAcceptedAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

photoSchema.index({ status: 1, createdAt: 1 });
photoSchema.index({ participantId: 1, status: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' } });
export const Photo = mongoose.model('Photo', photoSchema, 'photos');
