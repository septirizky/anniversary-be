import { randomBytes } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../../config/env.js';
import { ensurePrivatePhotoBucket, getPhotoS3Client } from '../../config/photoS3.js';
import { AppError } from '../../middleware/errorHandler.js';
import { AuditLog } from '../../models/AuditLog.js';
import { EventMedia } from '../../models/EventMedia.js';
import { logger } from '../../shared/logger.js';
import { validateAndProcessPhoto } from '../photos/photo.validation.js';

// event_media also holds the invitation song (kind INVITATION_MUSIC); photos have no kind.
const PHOTOS_ONLY = { kind: { $exists: false } };

async function signedMedia(media) {
  return {
    id: String(media._id),
    contentType: media.contentType,
    sizeBytes: media.sizeBytes,
    width: media.width,
    height: media.height,
    createdAt: media.createdAt,
    url: await getSignedUrl(getPhotoS3Client(), new GetObjectCommand({
      Bucket: media.bucket,
      Key: media.objectKey,
      ResponseContentType: media.contentType,
      ResponseContentDisposition: 'inline',
      ResponseCacheControl: 'private, max-age=300',
    }), { expiresIn: env.PHOTO_GET_URL_EXPIRES_SECONDS }),
    urlExpiresInSeconds: env.PHOTO_GET_URL_EXPIRES_SECONDS,
  };
}

export async function listEventMedia() {
  await ensurePrivatePhotoBucket();
  const media = await EventMedia.find(PHOTOS_ONLY).select('+bucket +objectKey').sort({ createdAt: 1 }).lean();
  return Promise.all(media.map(signedMedia));
}

export async function uploadEventMedia(files, actorId, requestId) {
  await ensurePrivatePhotoBucket();
  const client = getPhotoS3Client();
  const uploaded = [];
  try {
    for (const file of files) {
      const image = await validateAndProcessPhoto(file);
      const key = `event-media/${randomBytes(32).toString('hex')}`;
      await client.send(new PutObjectCommand({
        Bucket: env.S3_BUCKET_NAME,
        Key: key,
        Body: image.buffer,
        ContentType: image.contentType,
        CacheControl: 'private, max-age=300',
      }));
      try {
        const [media] = await EventMedia.create([{
          bucket: env.S3_BUCKET_NAME,
          objectKey: key,
          contentType: image.contentType,
          sizeBytes: image.sizeBytes,
          width: image.width,
          height: image.height,
          uploadedBy: actorId,
        }]);
        uploaded.push(media);
      } catch (error) {
        await client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET_NAME, Key: key })).catch((cleanupError) => {
          logger.error({ errorName: cleanupError.name }, 'Unreferenced invitation media cleanup failed');
        });
        throw error;
      }
    }
    await AuditLog.create({ actorUserId: actorId, action: 'EVENT_INVITATION_PHOTOS_UPLOADED', entityType: 'event_media', requestId, metadata: { count: uploaded.length } });
    return Promise.all(uploaded.map((media) => signedMedia({ ...media.toObject(), bucket: env.S3_BUCKET_NAME, objectKey: media.objectKey })));
  } catch (error) {
    for (const media of uploaded) {
      try {
        await client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET_NAME, Key: media.objectKey }));
        await EventMedia.deleteOne({ _id: media._id });
      } catch (cleanupError) {
        logger.error({ mediaId: String(media._id), errorName: cleanupError.name }, 'Invitation media cleanup failed');
      }
    }
    if (error instanceof AppError) throw error;
    logger.error({ errorName: error.name }, 'Invitation media upload failed');
    throw new AppError(502, 'EVENT_MEDIA_UPLOAD_FAILED', 'Foto kenangan tidak dapat disimpan');
  }
}

export async function deleteEventMedia(id, actorId, requestId) {
  const media = await EventMedia.findOne({ _id: id, ...PHOTOS_ONLY }).select('+bucket +objectKey');
  if (!media) throw new AppError(404, 'EVENT_MEDIA_NOT_FOUND', 'Foto kenangan tidak ditemukan');
  await ensurePrivatePhotoBucket();
  try {
    await getPhotoS3Client().send(new DeleteObjectCommand({ Bucket: media.bucket, Key: media.objectKey }));
    await EventMedia.deleteOne({ _id: media._id });
  } catch (error) {
    logger.error({ mediaId: String(media._id), errorName: error.name }, 'Invitation media deletion failed');
    throw new AppError(502, 'EVENT_MEDIA_DELETE_FAILED', 'Foto kenangan belum dapat dihapus');
  }
  await AuditLog.create({ actorUserId: actorId, action: 'EVENT_INVITATION_PHOTO_DELETED', entityType: 'event_media', entityId: media._id, requestId });
  return { deleted: true };
}
