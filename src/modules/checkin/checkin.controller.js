import { AppError } from '../../middleware/errorHandler.js';
import { getCheckinDashboard, getCheckinStats, inspectTicket, searchParticipants, confirmManualCheckin, confirmQrCheckin } from './checkin.service.js';

export async function scanTicket(req, res, next) {
  try {
    return res.json({ success: true, data: await inspectTicket(req.body.token, req.user, req.id), requestId: req.id });
  } catch (error) { return next(error); }
}

export async function confirmQrTicket(req, res, next) {
  try {
    return res.json({ success: true, data: await confirmQrCheckin({ ...req.body, operator: req.user, requestId: req.id }), requestId: req.id });
  } catch (error) { return next(error); }
}

export async function findParticipants(req, res, next) {
  try {
    return res.json({ success: true, data: { participants: await searchParticipants(req.validatedQuery.q) }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function confirmManualTicket(req, res, next) {
  try {
    return res.json({ success: true, data: await confirmManualCheckin({ ...req.body, operator: req.user, requestId: req.id }), requestId: req.id });
  } catch (error) { return next(error); }
}

export async function checkinDashboard(req, res, next) {
  try {
    return res.json({ success: true, data: await getCheckinDashboard(req.validatedQuery), requestId: req.id });
  } catch (error) { return next(error); }
}

export async function checkinStats(req, res, next) {
  try {
    return res.json({ success: true, data: { stats: await getCheckinStats() }, requestId: req.id });
  } catch (error) { return next(error); }
}

export function rejectParticipantIdScan(req, _res, next) {
  if (Object.hasOwn(req.body || {}, 'participantId')) return next(new AppError(400, 'QR_TOKEN_REQUIRED', 'QR scan memerlukan ticket token yang valid'));
  return next();
}
