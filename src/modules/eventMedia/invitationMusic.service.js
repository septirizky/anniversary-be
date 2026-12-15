import { randomBytes } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../../config/env.js';
import { ensurePrivatePhotoBucket, getPhotoS3Client } from '../../config/photoS3.js';
import { AppError } from '../../middleware/errorHandler.js';
import { AuditLog } from '../../models/AuditLog.js';
import { InvitationMusic, MUSIC_FILTER } from '../../models/InvitationMusic.js';
import { logger } from '../../shared/logger.js';

export const MUSIC_MAX_BYTES = 15 * 1024 * 1024;
// Long enough for a guest to keep the invitation open and listen (the browser fetches the
// song in ranges while it plays, each request needs a valid signature).
const MUSIC_URL_EXPIRES_SECONDS = 6 * 60 * 60;

// Detect the format from the file's bytes, not its name or the browser's MIME type.
export function detectAudio(buffer) {
  if (buffer.length < 12) return null;
  if (buffer.toString('latin1', 0, 3) === 'ID3') return { contentType: 'audio/mpeg', extension: 'mp3' };
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return { contentType: 'audio/mpeg', extension: 'mp3' };
  if (buffer.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buffer.toString('latin1', 8, 12);
    if (['M4A ', 'M4B ', 'mp42', 'isom', 'iso2', 'dash'].includes(brand)) return { contentType: 'audio/mp4', extension: 'm4a' };
  }
  return null;
}

export function titleFrom(originalName = '') {
  // multer decodes multipart filenames as latin1; recover UTF-8 and drop the extension.
  const name = Buffer.from(originalName, 'latin1').toString('utf8').replace(/\.[^.]+$/, '');
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[_]+/g, ' ').trim().slice(0, 120);
  return clean || 'Musik undangan';
}

async function present(music) {
  if (!music) return null;
  return {
    title: music.title,
    contentType: music.contentType,
    sizeBytes: music.sizeBytes,
    updatedAt: music.updatedAt,
    url: await getSignedUrl(getPhotoS3Client(), new GetObjectCommand({
      Bucket: music.bucket,
      Key: music.objectKey,
      ResponseContentType: music.contentType,
      ResponseContentDisposition: 'inline',
      ResponseCacheControl: 'private, max-age=3600',
    }), { expiresIn: MUSIC_URL_EXPIRES_SECONDS }),
  };
}

const readMusic = () => InvitationMusic.findOne(MUSIC_FILTER).sort({ updatedAt: -1 }).lean();

async function writeMusic(music) {
  return InvitationMusic.findOneAndUpdate(MUSIC_FILTER, { $set: music, $setOnInsert: MUSIC_FILTER }, { upsert: true, returnDocument: 'after', runValidators: true }).lean();
}

export async function getInvitationMusic() {
  const music = await readMusic();
  if (!music) return null;
  await ensurePrivatePhotoBucket();
  return present(music);
}

export async function replaceInvitationMusic(file, actorId, requestId) {
  const detected = detectAudio(file.buffer);
  if (!detected) throw new AppError(415, 'MUSIC_TYPE_UNSUPPORTED', 'File harus berupa lagu MP3 atau M4A');
  await ensurePrivatePhotoBucket();
  const client = getPhotoS3Client();
  const key = `invitation-music/${randomBytes(32).toString('hex')}.${detected.extension}`;
  try {
    await client.send(new PutObjectCommand({ Bucket: env.S3_BUCKET_NAME, Key: key, Body: file.buffer, ContentType: detected.contentType, CacheControl: 'private, max-age=3600' }));
  } catch (error) {
    logger.error({ errorName: error.name }, 'Invitation music upload failed');
    throw new AppError(502, 'MUSIC_UPLOAD_FAILED', 'Musik tidak dapat disimpan');
  }
  const previous = await readMusic();
  let music = { bucket: env.S3_BUCKET_NAME, objectKey: key, title: titleFrom(file.originalname), contentType: detected.contentType, sizeBytes: file.size, uploadedBy: actorId };
  try {
    music = await writeMusic(music);
  } catch (error) {
    await client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET_NAME, Key: key })).catch(() => {});
    throw error;
  }
  if (previous) {
    await client.send(new DeleteObjectCommand({ Bucket: previous.bucket, Key: previous.objectKey })).catch((error) => {
      logger.error({ errorName: error.name }, 'Previous invitation music cleanup failed');
    });
  }
  await AuditLog.create({ actorUserId: actorId, action: 'INVITATION_MUSIC_UPDATED', entityType: 'invitation_music', entityId: music._id, requestId, metadata: { title: music.title, sizeBytes: music.sizeBytes, replaced: Boolean(previous) } });
  return present(music);
}

export async function deleteInvitationMusic(actorId, requestId) {
  const music = await readMusic();
  if (!music) throw new AppError(404, 'MUSIC_NOT_FOUND', 'Belum ada musik undangan');
  await ensurePrivatePhotoBucket();
  try {
    await getPhotoS3Client().send(new DeleteObjectCommand({ Bucket: music.bucket, Key: music.objectKey }));
  } catch (error) {
    logger.error({ errorName: error.name }, 'Invitation music deletion failed');
    throw new AppError(502, 'MUSIC_DELETE_FAILED', 'Musik belum dapat dihapus');
  }
  await InvitationMusic.deleteMany(MUSIC_FILTER);
  await AuditLog.create({ actorUserId: actorId, action: 'INVITATION_MUSIC_DELETED', entityType: 'invitation_music', requestId, metadata: { title: music.title } });
  return { deleted: true };
}
