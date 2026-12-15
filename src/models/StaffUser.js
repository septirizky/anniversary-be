import mongoose from 'mongoose';

export const STAFF_ROLES = Object.freeze([
  'ADMIN',
  'CHECKIN_OPERATOR',
  'GAME_OPERATOR',
  'STAGE_OPERATOR',
]);

const staffUserSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, trim: true, lowercase: true, unique: true, maxlength: 64 },
    passwordHash: { type: String, required: true, select: false },
    displayName: { type: String, required: true, trim: true, maxlength: 100 },
    role: { type: String, required: true, enum: STAFF_ROLES, index: true },
    isActive: { type: Boolean, default: true, index: true },
    lastLoginAt: { type: Date, default: null },
    // DESK = a check-in desk link (no login; opened via a secret URL by volunteers).
    // Desk accounts can never sign in to the dashboard.
    kind: { type: String, enum: ['STAFF', 'DESK'], default: 'STAFF', index: true },
    deskTokenHash: { type: String, select: false, default: undefined },
    deskTokenEncrypted: { type: String, select: false, default: undefined },
    deskExpiresAt: { type: Date, default: undefined },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: undefined },
  },
  { timestamps: true, versionKey: false },
);

staffUserSchema.index({ role: 1, isActive: 1 });
staffUserSchema.index({ deskTokenHash: 1 }, { unique: true, partialFilterExpression: { deskTokenHash: { $type: 'string' } } });

export const StaffUser = mongoose.model('StaffUser', staffUserSchema, 'users');
