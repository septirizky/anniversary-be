import mongoose from 'mongoose';
import { AppError } from '../../middleware/errorHandler.js';
import { Participant } from '../../models/Participant.js';
import { Photo } from '../../models/Photo.js';
import { deleteParticipantPhoto, getParticipantPhoto, getPhotoUrl, replaceParticipantPhoto, toPhotoResponse } from './photo.service.js';

function ownProfileFields(participant) {
  return {
    id: String(participant._id),
    participantCode: participant.participantCode,
    fullName: participant.fullName,
    phone: participant.phone || '',
    outlet: participant.outlet || '',
    department: participant.department || '',
    character: participant.characterId ? { id: String(participant.characterId._id), name: participant.characterId.name, category: participant.characterId.category } : null,
  };
}

export async function getOwnProfile(req, res, next) {
  try {
    const participant = await Participant.findById(req.participant._id).populate('characterId', 'name category').lean();
    if (!participant || participant.status !== 'ACTIVE') throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan');
    const photo = await getParticipantPhoto(participant._id);
    return res.json({ success: true, data: { participant: ownProfileFields(participant), photo, hasPhotoConsent: Boolean(photo?.consentAcceptedAt) }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function getOwnPhoto(req, res, next) {
  try {
    const photo = await getParticipantPhoto(req.participant._id);
    if (!photo) throw new AppError(404, 'PHOTO_NOT_FOUND', 'Peserta belum memiliki foto');
    return res.json({ success: true, data: { photo }, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function uploadOwnPhoto(req, res, next) {
  try {
    const result = await replaceParticipantPhoto(req.participant._id, req.file);
    return res.status(201).json({ success: true, data: result, requestId: req.id });
  } catch (error) { return next(error); }
}

export async function removeOwnPhoto(req, res, next) {
  try {
    return res.json({ success: true, data: await deleteParticipantPhoto(req.participant._id), requestId: req.id });
  } catch (error) { return next(error); }
}

export async function getAdminParticipantPhoto(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw new AppError(400, 'VALIDATION_ERROR', 'Participant ID is invalid');
    const participant = await Participant.findOne({ _id: req.params.id, status: 'ACTIVE' });
    if (!participant) throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan');
    const photo = await Photo.findOne({ _id: participant.photoId, participantId: participant._id, status: 'ACTIVE' }).select('+bucket +objectKey +thumbnailObjectKey');
    if (!photo) throw new AppError(404, 'PHOTO_NOT_FOUND', 'Peserta belum memiliki foto');
    return res.json({ success: true, data: { photo: toPhotoResponse(photo, await getPhotoUrl(photo, { original: true })) }, requestId: req.id });
  } catch (error) { return next(error); }
}
