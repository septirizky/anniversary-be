import { fileTypeFromBuffer } from 'file-type';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/errorHandler.js';
import { logger } from '../../shared/logger.js';

import { ImageFormatError, stripImageMetadata } from './imageMetadata.js';

const MAX_FILE_BYTES = Math.min(env.PHOTO_MAX_SIZE_BYTES, 5 * 1024 * 1024);
const SUPPORTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_INPUT_PIXELS = 25_000_000;

// sharp is loaded on first use, not at startup: its prebuilt binaries need an x86-64-v2 CPU.
// Where it cannot load (e.g. a VM with a generic "kvm64" CPU type) photos take a
// dependency-free path instead: validated, metadata (GPS etc.) stripped, stored unresized.
let sharpModule;
async function loadSharp() {
  if (sharpModule === undefined) {
    sharpModule = import('sharp').then((mod) => mod.default).catch((error) => {
      logger.warn({ errorName: error.name, reason: String(error.message).split('\n').slice(0, 2).join(' | ') }, 'sharp unavailable; using dependency-free photo processing (no resize)');
      return null;
    });
  }
  return sharpModule;
}

function processWithoutSharp(file, mime) {
  let result;
  try { result = stripImageMetadata(file.buffer, mime); }
  catch (error) {
    if (error instanceof ImageFormatError) throw new AppError(415, 'PHOTO_DECODE_FAILED', 'File foto rusak atau dimensinya tidak didukung');
    throw error;
  }
  if (result.width * result.height > MAX_INPUT_PIXELS) throw new AppError(415, 'PHOTO_DECODE_FAILED', 'File foto rusak atau dimensinya tidak didukung');
  return {
    buffer: result.buffer,
    thumbnailBuffer: result.buffer,
    contentType: mime,
    thumbnailContentType: mime,
    sizeBytes: result.buffer.length,
    thumbnailSizeBytes: result.buffer.length,
    width: result.width,
    height: result.height,
  };
}

export async function validateAndProcessPhoto(file) {
  if (!file?.buffer?.length) throw new AppError(400, 'PHOTO_REQUIRED', 'Pilih foto terlebih dahulu');
  if (file.buffer.length > MAX_FILE_BYTES) throw new AppError(413, 'PHOTO_TOO_LARGE', 'Ukuran foto maksimal 5 MB');
  if (!SUPPORTED_TYPES.has(file.mimetype) || !env.PHOTO_ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    throw new AppError(415, 'PHOTO_INVALID_TYPE', 'Format foto harus JPEG, PNG, atau WebP');
  }

  const detected = await fileTypeFromBuffer(file.buffer);
  if (!detected || detected.mime !== file.mimetype || !SUPPORTED_TYPES.has(detected.mime)) {
    throw new AppError(415, 'PHOTO_SIGNATURE_MISMATCH', 'Isi file tidak cocok dengan format foto yang dikirim');
  }

  const sharp = await loadSharp();
  if (!sharp) return processWithoutSharp(file, detected.mime);

  try {
    const format = detected.mime === 'image/jpeg' ? 'jpeg' : detected.mime === 'image/png' ? 'png' : 'webp';
    const pipeline = sharp(file.buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true });
    if (format === 'jpeg') pipeline.jpeg({ quality: 88, mozjpeg: true });
    if (format === 'png') pipeline.png({ compressionLevel: 8, adaptiveFiltering: true });
    if (format === 'webp') pipeline.webp({ quality: 86 });
    const { data: normalizedBuffer, info } = await pipeline.toBuffer({ resolveWithObject: true });
    const thumbnailBuffer = await sharp(normalizedBuffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    return {
      buffer: normalizedBuffer,
      thumbnailBuffer,
      contentType: detected.mime,
      thumbnailContentType: 'image/webp',
      sizeBytes: normalizedBuffer.length,
      thumbnailSizeBytes: thumbnailBuffer.length,
      width: info.width,
      height: info.height,
    };
  } catch {
    throw new AppError(415, 'PHOTO_DECODE_FAILED', 'File foto rusak atau dimensinya tidak didukung');
  }
}
