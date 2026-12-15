import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../../config/env.js';
import { assertPhotoStorageConfigured, ensurePrivatePhotoBucket, getPhotoS3Client } from '../../config/photoS3.js';
import { AppError } from '../../middleware/errorHandler.js';
import { Participant } from '../../models/Participant.js';
import { Photo } from '../../models/Photo.js';
import { logger } from '../../shared/logger.js';
import { validateAndProcessPhoto } from './photo.validation.js';

const PRIVATE_SELECT = '+bucket +objectKey +thumbnailObjectKey';
const imageKey = () => `participant-photos/${randomBytes(32).toString('hex')}`;

async function deletePhotoObjects(photo) {
  assertPhotoStorageConfigured();
  const client = getPhotoS3Client();
  try {
    await client.send(new DeleteObjectCommand({ Bucket: photo.bucket, Key: photo.objectKey }));
    await client.send(new DeleteObjectCommand({ Bucket: photo.bucket, Key: photo.thumbnailObjectKey }));
    await Photo.updateOne({ _id: photo._id }, { $set: { status: 'DELETED' } });
    return true;
  } catch (error) {
    await Photo.updateOne({ _id: photo._id }, { $set: { status: 'DELETE_PENDING' } }).catch(() => {});
    logger.error({ photoId: String(photo._id), errorName: error.name }, 'Participant photo cleanup deferred');
    return false;
  }
}

async function loadPhoto(photoId) {
  return Photo.findById(photoId).select(PRIVATE_SELECT);
}

export async function getPhotoUrl(photo, { original = false } = {}) {
  await ensurePrivatePhotoBucket();
  const key = original ? photo.objectKey : photo.thumbnailObjectKey;
  return getSignedUrl(getPhotoS3Client(), new GetObjectCommand({
    Bucket: photo.bucket,
    Key: key,
    ResponseContentType: original ? photo.contentType : (photo.thumbnailContentType || 'image/webp'),
    ResponseContentDisposition: 'inline',
    ResponseCacheControl: 'private, max-age=300',
  }), { expiresIn: env.PHOTO_GET_URL_EXPIRES_SECONDS });
}

// Signed thumbnail links for the active photos of these participants, as a Map
// participantId -> url. Staff screens only (leaderboard and lucky draw stage).
export async function photoUrlsFor(participantIds) {
  const ids = [...new Set(participantIds.filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const photos = await Photo.find({ participantId: { $in: ids }, status: 'ACTIVE' })
    .select('+bucket +objectKey +thumbnailObjectKey participantId contentType thumbnailContentType').lean();
  return new Map(await Promise.all(photos.map(async (photo) => [String(photo.participantId), await getPhotoUrl(photo)])));
}

export function toPhotoResponse(photo, url) {
  return {
    id: String(photo._id),
    contentType: photo.contentType,
    sizeBytes: photo.sizeBytes,
    width: photo.width,
    height: photo.height,
    consentAcceptedAt: photo.consentAcceptedAt,
    url,
    urlExpiresInSeconds: env.PHOTO_GET_URL_EXPIRES_SECONDS,
  };
}

export async function getParticipantPhoto(participantId) {
  assertPhotoStorageConfigured();
  const photo = await Photo.findOne({ participantId, status: 'ACTIVE' }).select(PRIVATE_SELECT);
  if (!photo) return null;
  return toPhotoResponse(photo, await getPhotoUrl(photo));
}

export async function replaceParticipantPhoto(participantId, file) {
  const processed = await validateAndProcessPhoto(file);
  await ensurePrivatePhotoBucket();
  const participantExists = await Participant.exists({ _id: participantId, status: 'ACTIVE' });
  if (!participantExists) throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan');

  const prefix = imageKey();
  const photo = await Photo.create({
    participantId,
    bucket: env.S3_BUCKET_NAME,
    objectKey: `${prefix}/image`,
    thumbnailObjectKey: `${prefix}/thumbnail.webp`,
    contentType: processed.contentType,
    sizeBytes: processed.sizeBytes,
    thumbnailSizeBytes: processed.thumbnailSizeBytes,
    thumbnailContentType: processed.thumbnailContentType || 'image/webp',
    width: processed.width,
    height: processed.height,
    status: 'UPLOADING',
    consentAcceptedAt: new Date(),
  });

  let uploadedPhoto;
  let previousPhotoId = null;
  const client = getPhotoS3Client();
  try {
    await client.send(new PutObjectCommand({
      Bucket: photo.bucket,
      Key: photo.objectKey,
      Body: processed.buffer,
      ContentType: photo.contentType,
      CacheControl: 'private, max-age=300',
    }));
    await client.send(new PutObjectCommand({
      Bucket: photo.bucket,
      Key: photo.thumbnailObjectKey,
      Body: processed.thumbnailBuffer,
      ContentType: processed.thumbnailContentType || 'image/webp',
      CacheControl: 'private, max-age=300',
    }));

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const participant = await Participant.findOne({ _id: participantId, status: 'ACTIVE' }).session(session);
        if (!participant) throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan');
        previousPhotoId = participant.photoId || null;
        if (previousPhotoId) {
          await Photo.updateOne({ _id: previousPhotoId, participantId, status: 'ACTIVE' }, { $set: { status: 'DELETE_PENDING' } }, { session });
        }
        uploadedPhoto = await Photo.findById(photo._id).session(session);
        uploadedPhoto.status = 'ACTIVE';
        await uploadedPhoto.save({ session });
        participant.photoId = uploadedPhoto._id;
        await participant.save({ session });
      });
    } finally {
      await session.endSession();
    }
  } catch (error) {
    const committed = await Participant.exists({ _id: participantId, photoId: photo._id }).catch(() => false);
    if (!committed) {
      const retryPhoto = await loadPhoto(photo._id).catch(() => null);
      if (retryPhoto) {
        await Photo.updateOne({ _id: retryPhoto._id }, { $set: { status: 'DELETE_PENDING' } }).catch(() => {});
        await deletePhotoObjects(retryPhoto);
      }
      if (error instanceof AppError) throw error;
      logger.error({ photoId: String(photo._id), errorName: error.name }, 'Participant photo upload failed');
      throw new AppError(502, 'PHOTO_UPLOAD_FAILED', 'Foto tidak dapat disimpan. Foto sebelumnya tetap digunakan.');
    }
    uploadedPhoto = await loadPhoto(photo._id);
  }

  let cleanupPending = false;
  if (previousPhotoId && String(previousPhotoId) !== String(photo._id)) {
    const previous = await loadPhoto(previousPhotoId);
    if (previous) cleanupPending = !(await deletePhotoObjects(previous));
  }
  const activePhoto = await loadPhoto(photo._id);
  return { photo: toPhotoResponse(activePhoto, await getPhotoUrl(activePhoto)), cleanupPending };
}

export async function deleteParticipantPhoto(participantId) {
  const session = await mongoose.startSession();
  let photoId = null;
  try {
    await session.withTransaction(async () => {
      const participant = await Participant.findOne({ _id: participantId, status: 'ACTIVE' }).session(session);
      if (!participant) throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan');
      photoId = participant.photoId || null;
      if (!photoId) return;
      await Photo.updateOne({ _id: photoId, participantId, status: 'ACTIVE' }, { $set: { status: 'DELETE_PENDING' } }, { session });
      participant.photoId = null;
      await participant.save({ session });
    });
  } finally { await session.endSession(); }
  if (!photoId) return { deleted: false, cleanupPending: false };
  const photo = await loadPhoto(photoId);
  const deleted = photo ? await deletePhotoObjects(photo) : true;
  return { deleted: true, cleanupPending: !deleted };
}

export async function retryPhotoCleanupBatch() {
  if (mongoose.connection.readyState !== 1) return;
  const staleBefore = new Date(Date.now() - 60 * 60 * 1000);
  const pending = await Photo.find({
    $or: [
      { status: 'DELETE_PENDING' },
      { status: 'UPLOADING', createdAt: { $lt: staleBefore } },
    ],
  }).select(PRIVATE_SELECT).sort({ createdAt: 1 }).limit(20);
  for (const photo of pending) await deletePhotoObjects(photo);
}

let cleanupTimer;
export function startPhotoCleanupWorker() {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => {
    void retryPhotoCleanupBatch().catch((error) => logger.error({ errorName: error.name }, 'Participant photo cleanup batch failed'));
  }, 60_000);
  cleanupTimer.unref();
}
export function stopPhotoCleanupWorker() { clearInterval(cleanupTimer); cleanupTimer = undefined; }
