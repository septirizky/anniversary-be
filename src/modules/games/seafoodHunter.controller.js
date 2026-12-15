import { AppError } from '../../middleware/errorHandler.js';
import { GameSession } from '../../models/GameSession.js';
import { closeEventSession, getCurrentGameSession, getPlayerSession, getPlayerSessionStatus, joinGame, loadPublicGameConfig, operatorDashboard, openEventSession, participantGameSummary, resultsForEventSession, submitCatch } from './seafoodHunter.service.js';

export async function publicGameConfig(_req, res, next) {
  try { return res.json({ success: true, data: await loadPublicGameConfig() }); }
  catch (error) { return next(error); }
}

export async function participantGameInfo(req, res, next) {
  try { return res.json({ success: true, data: await participantGameSummary(req.participant), requestId: req.id }); }
  catch (error) { return next(error); }
}

export async function participantJoinGame(req, res, next) {
  try { return res.status(201).json({ success: true, data: await joinGame(req.participant, req.id), requestId: req.id }); }
  catch (error) { return next(error); }
}

export async function participantCurrentGame(req, res, next) {
  try { return res.json({ success: true, data: await getCurrentGameSession(req.participant), requestId: req.id }); }
  catch (error) { return next(error); }
}

export async function participantGameSession(req, res, next) {
  try { return res.json({ success: true, data: await getPlayerSession(req.participant, req.params.id), requestId: req.id }); }
  catch (error) { return next(error); }
}

export async function participantGameSessionStatus(req, res, next) {
  try { return res.json({ success: true, data: await getPlayerSessionStatus(req.participant, req.params.id), requestId: req.id }); }
  catch (error) { return next(error); }
}

export async function participantCatch(req, res, next) {
  try {
    const data = await submitCatch({ participant: req.participant, gameSessionId: req.params.id, ...req.body, requestId: req.id });
    return res.json({ success: true, data, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function operatorOpen(req, res, next) {
  try {
    const session = await openEventSession(req.user, req.id);
    return res.status(201).json({ success: true, data: { session }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function operatorClose(req, res, next) {
  try {
    const session = await closeEventSession(req.user, req.params.id, req.id);
    return res.json({ success: true, data: { session }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function operatorState(_req, res, next) {
  try { return res.json({ success: true, data: await operatorDashboard() }); }
  catch (error) { return next(error); }
}

export async function operatorResults(req, res, next) {
  try {
    const eventSession = await GameSession.findOne({ _id: req.params.id, scope: 'EVENT' }).select('_id status openedAt completedAt').lean();
    if (!eventSession) throw new AppError(404, 'GAME_SESSION_NOT_FOUND', 'Sesi permainan tidak ditemukan.');
    const results = await resultsForEventSession(req.params.id);
    return res.json({ success: true, data: { results }, requestId: req.id });
  } catch (error) { return next(error); }
}
