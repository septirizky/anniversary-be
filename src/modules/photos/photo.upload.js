import multer from 'multer';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/errorHandler.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.min(env.PHOTO_MAX_SIZE_BYTES, 5 * 1024 * 1024), files: 1, fields: 2, parts: 3 },
}).single('photo');

export function parsePhotoUpload(req, res, next) {
  upload(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      return next(new AppError(tooLarge ? 413 : 400, tooLarge ? 'PHOTO_TOO_LARGE' : 'PHOTO_UPLOAD_INVALID', tooLarge ? 'Ukuran foto maksimal 5 MB' : 'Form upload foto tidak valid'));
    }
    if (error) return next(new AppError(400, 'PHOTO_UPLOAD_INVALID', 'Form upload foto tidak valid'));
    if (req.body?.consentAccepted !== 'true') return next(new AppError(400, 'PHOTO_CONSENT_REQUIRED', 'Persetujuan penggunaan foto wajib diberikan sebelum upload'));
    return next();
  });
}
