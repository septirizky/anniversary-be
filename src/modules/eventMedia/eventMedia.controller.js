import mongoose from 'mongoose';
import { AppError } from '../../middleware/errorHandler.js';
import { deleteEventMedia, listEventMedia, uploadEventMedia } from './eventMedia.service.js';

export async function getPublicEventMedia(req, res, next) {
  try { return res.json({ success: true, data: { photos: await listEventMedia() }, requestId: req.id }); }
  catch (error) { return next(error); }
}

export async function getAdminEventMedia(req, res, next) { return getPublicEventMedia(req, res, next); }

export async function postAdminEventMedia(req, res, next) {
  try {
    const photos = await uploadEventMedia(req.files, req.user._id, req.id);
    return res.status(201).json({ success: true, data: { photos }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function removeAdminEventMedia(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw new AppError(400, 'VALIDATION_ERROR', 'ID foto tidak valid');
    const data = await deleteEventMedia(req.params.id, req.user._id, req.id);
    return res.json({ success: true, data, requestId: req.id });
  } catch (error) { return next(error); }
}
