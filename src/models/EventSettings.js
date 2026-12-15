import mongoose from 'mongoose';

// Single document (scope MAIN) holding the event details shown on every invitation.
// Times are local Jakarta time (WIB, UTC+7).
const dresscodeColorSchema = new mongoose.Schema({
  label: { type: String, required: true, trim: true, maxlength: 30 },
  // SOLID uses `color`; GOLD/SILVER show the metallic texture from the invitation design.
  finish: { type: String, enum: ['SOLID', 'GOLD', 'SILVER'], default: 'SOLID' },
  color: { type: String, match: /^#[0-9a-fA-F]{6}$/, default: '#000000' },
}, { _id: false });

const eventSettingsSchema = new mongoose.Schema({
  scope: { type: String, enum: ['MAIN'], default: 'MAIN', unique: true },
  eventDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  startTime: { type: String, required: true, match: /^\d{2}:\d{2}$/ },
  endTime: { type: String, required: true, match: /^\d{2}:\d{2}$/ },
  venueName: { type: String, required: true, trim: true, maxlength: 80 },
  venueAddress: { type: String, required: true, trim: true, maxlength: 300 },
  mapsUrl: { type: String, trim: true, maxlength: 500, default: '' },
  dresscodeNote: { type: String, trim: true, maxlength: 80, default: 'Please Dress Accordingly' },
  // Shown as "Theme: …" under the dresscode title; empty hides it.
  dresscodeTheme: { type: String, trim: true, maxlength: 60, default: '' },
  dresscode: { type: [dresscodeColorSchema], default: undefined },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: null },
}, { timestamps: true, versionKey: false });

export const EventSettings = mongoose.model('EventSettings', eventSettingsSchema, 'eventSettings');
