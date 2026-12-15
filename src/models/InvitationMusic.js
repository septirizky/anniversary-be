import mongoose from 'mongoose';

// The background song of the digital invitation: a single document with
// kind INVITATION_MUSIC. It lives in the existing event_media collection because the shared
// Atlas cluster is at its 500-collection limit, so no new collection can be created.
// Photo queries exclude it ({ kind: { $exists: false } }).
const invitationMusicSchema = new mongoose.Schema({
  kind: { type: String, enum: ['INVITATION_MUSIC'], default: 'INVITATION_MUSIC', required: true },
  bucket: { type: String, required: true },
  objectKey: { type: String, required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  contentType: { type: String, required: true, enum: ['audio/mpeg', 'audio/mp4'] },
  sizeBytes: { type: Number, required: true, min: 1 },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', required: true },
}, { timestamps: true, versionKey: false, autoIndex: false, autoCreate: false });

export const InvitationMusic = mongoose.model('InvitationMusic', invitationMusicSchema, 'event_media');
export const MUSIC_FILTER = { kind: 'INVITATION_MUSIC' };
