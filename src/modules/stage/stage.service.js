import mongoose from 'mongoose';
import { AuditLog } from '../../models/AuditLog.js';
import { StageControl } from '../../models/StageControl.js';
import { AppError } from '../../middleware/errorHandler.js';
import { publishStageView } from '../../sockets/index.js';

const allowedViews = ['WELCOME', 'QUIZ', 'LEADERBOARD', 'LUCKY_DRAW'];

export async function getStageView() {
  const current = await StageControl.findOne({ scope: 'MAIN' }).select('activeView updatedAt').lean();
  return { activeView: current?.activeView || 'WELCOME', updatedAt: current?.updatedAt || null };
}

export async function setStageView(activeView, actor, requestId) {
  if (!allowedViews.includes(activeView)) throw new AppError(400, 'INVALID_STAGE_VIEW', 'Tampilan panggung tidak dikenal.');
  const session = await mongoose.startSession();
  let view;
  let changed = false;
  try {
    await session.withTransaction(async () => {
      const before = await StageControl.findOne({ scope: 'MAIN' }).session(session).lean();
      if (before?.activeView === activeView) {
        view = { activeView: before.activeView, updatedAt: before.updatedAt };
        return;
      }
      const updated = await StageControl.findOneAndUpdate(
        { scope: 'MAIN' },
        { $set: { activeView, updatedBy: actor._id }, $setOnInsert: { scope: 'MAIN' } },
        { new: true, upsert: true, runValidators: true, session },
      );
      view = { activeView: updated.activeView, updatedAt: updated.updatedAt };
      changed = true;
      await AuditLog.create([{
        actorUserId: actor._id,
        action: 'STAGE_VIEW_CHANGED',
        entityType: 'stage',
        entityId: updated._id,
        requestId,
        before: before ? { activeView: before.activeView } : { activeView: 'WELCOME' },
        after: { activeView },
      }], { session });
    });
  } finally { await session.endSession(); }
  if (changed) publishStageView(view);
  return view;
}
