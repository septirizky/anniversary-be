import mongoose from 'mongoose';

const targetSchema = new mongoose.Schema({
  targetId: { type: String, required: true },
  nonceHash: { type: String, required: true, select: false },
  characterId: { type: String, required: true },
  x: { type: Number, required: true, min: 0, max: 100 },
  y: { type: Number, required: true, min: 0, max: 100 },
  status: { type: String, enum: ['ISSUED', 'CAUGHT'], default: 'ISSUED' },
  issuedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
}, { _id: false });

const gameSessionSchema = new mongoose.Schema({
  scope: { type: String, enum: ['EVENT', 'PARTICIPANT'], required: true, index: true },
  parentSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'GameSession', default: null, index: true },
  participantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', default: null, index: true },
  gameType: { type: String, enum: ['SEAFOOD_HUNTER'], default: 'SEAFOOD_HUNTER' },
  status: { type: String, enum: ['PENDING', 'ACTIVE', 'COMPLETED', 'EXPIRED'], default: 'PENDING', index: true },
  openedAt: { type: Date, default: null },
  startsAt: { type: Date, default: null },
  endsAt: { type: Date, default: null },
  resultsEndsAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  durationSeconds: { type: Number, default: 60, min: 1 },
  score: { type: Number, default: 0 },
  catchCount: { type: Number, default: 0 },
  participantJoinCount: { type: Number, default: 0 },
  lastCatchAt: { type: Date, default: null },
  targets: { type: [targetSchema], default: [] },
  configuration: { type: mongoose.Schema.Types.Mixed, default: {} },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: null },
  closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffUser', default: null },
}, { timestamps: true, versionKey: false });

gameSessionSchema.index({ scope: 1, status: 1, createdAt: -1 });
gameSessionSchema.index({ scope: 1, participantId: 1, status: 1 });
gameSessionSchema.index({ scope: 1, status: 1, endsAt: 1 });
gameSessionSchema.index({ scope: 1 }, { unique: true, partialFilterExpression: { scope: 'EVENT', status: 'ACTIVE' }, name: 'one_active_seafood_hunter_event_session' });
gameSessionSchema.index({ participantId: 1 }, { unique: true, partialFilterExpression: { scope: 'PARTICIPANT', status: 'ACTIVE' }, name: 'one_active_seafood_hunter_session_per_participant' });
gameSessionSchema.index({ participantId: 1 }, { unique: true, partialFilterExpression: { scope: 'PARTICIPANT', status: 'PENDING' }, name: 'one_pending_seafood_hunter_session_per_participant' });

export const GameSession = mongoose.model('GameSession', gameSessionSchema, 'gameSessions');
