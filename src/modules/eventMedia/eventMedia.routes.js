import { Router } from 'express';
import { requireRoles } from '../auth/auth.middleware.js';
import { getAdminEventMedia, getPublicEventMedia, postAdminEventMedia, removeAdminEventMedia } from './eventMedia.controller.js';
import { parseEventMediaUpload, parseMusicUpload } from './eventMedia.upload.js';
import { deleteInvitationMusic, getInvitationMusic, replaceInvitationMusic } from './invitationMusic.service.js';

const getMusic = async (req, res, next) => {
  try { return res.json({ success: true, data: { music: await getInvitationMusic() }, requestId: req.id }); }
  catch (error) { return next(error); }
};

export const publicEventMediaRouter = Router();
publicEventMediaRouter.get('/invitation-photos', getPublicEventMedia);
publicEventMediaRouter.get('/music', getMusic);

export const adminEventMediaRouter = Router();
adminEventMediaRouter.use(requireRoles('ADMIN'));
adminEventMediaRouter.get('/invitation-photos', getAdminEventMedia);
adminEventMediaRouter.post('/invitation-photos', parseEventMediaUpload, postAdminEventMedia);
adminEventMediaRouter.delete('/invitation-photos/:id', removeAdminEventMedia);
adminEventMediaRouter.get('/music', getMusic);
adminEventMediaRouter.put('/music', parseMusicUpload, async (req, res, next) => {
  try { return res.json({ success: true, data: { music: await replaceInvitationMusic(req.file, req.user._id, req.id) }, requestId: req.id }); }
  catch (error) { return next(error); }
});
adminEventMediaRouter.delete('/music', async (req, res, next) => {
  try { return res.json({ success: true, data: await deleteInvitationMusic(req.user._id, req.id), requestId: req.id }); }
  catch (error) { return next(error); }
});
