import multer from 'multer';
import { AppError } from '../../middleware/errorHandler.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 10, fields: 0, parts: 10 },
}).array('photos', 10);

export function parseEventMediaUpload(req, _res, next) {
  upload(req, _res, (error) => {
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      return next(new AppError(tooLarge ? 413 : 400, tooLarge ? 'EVENT_MEDIA_TOO_LARGE' : 'EVENT_MEDIA_UPLOAD_INVALID', tooLarge ? 'Ukuran setiap foto maksimal 5 MB' : 'Upload maksimal 10 foto per proses'));
    }
    if (error) return next(new AppError(400, 'EVENT_MEDIA_UPLOAD_INVALID', 'Form upload foto tidak valid'));
    if (!req.files?.length) return next(new AppError(400, 'EVENT_MEDIA_REQUIRED', 'Pilih minimal satu foto'));
    return next();
  });
}

const musicUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
}).single('music');

export function parseMusicUpload(req, _res, next) {
  musicUpload(req, _res, (error) => {
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      return next(new AppError(tooLarge ? 413 : 400, tooLarge ? 'MUSIC_TOO_LARGE' : 'MUSIC_UPLOAD_INVALID', tooLarge ? 'Ukuran lagu maksimal 15 MB' : 'Form upload musik tidak valid'));
    }
    if (error) return next(new AppError(400, 'MUSIC_UPLOAD_INVALID', 'Form upload musik tidak valid'));
    if (!req.file) return next(new AppError(400, 'MUSIC_REQUIRED', 'Pilih file lagu'));
    return next();
  });
}
