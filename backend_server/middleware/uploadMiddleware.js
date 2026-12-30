const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'templates');
const MAX_MEDIA_SIZE_BYTES = 50 * 1024 * 1024;
const ALLOWED_IMAGE_MIME_TYPES = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif'
};
const ALLOWED_VIDEO_MIME_TYPES = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-m4v': '.m4v'
};
const ALLOWED_MIME_TYPES = {
  ...ALLOWED_IMAGE_MIME_TYPES,
  ...ALLOWED_VIDEO_MIME_TYPES
};

function isVideoMimeType(mimeType) {
  return Object.prototype.hasOwnProperty.call(ALLOWED_VIDEO_MIME_TYPES, mimeType);
}

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const ext = ALLOWED_MIME_TYPES[file.mimetype] || '.bin';
    cb(null, `${randomUUID()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_MEDIA_SIZE_BYTES,
    files: 4
  },
  fileFilter: (req, file, cb) => {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_MIME_TYPES, file.mimetype)) {
      const error = new Error(
        'Only JPEG, PNG, WebP, GIF images and MP4, WebM, MOV, M4V videos are allowed'
      );
      error.status = 400;
      return cb(error);
    }
    return cb(null, true);
  }
});

const uploadTemplateImage = upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'thumbnail', maxCount: 1 },
  { name: 'overlay', maxCount: 1 },
  { name: 'video', maxCount: 1 },
  { name: 'media', maxCount: 1 },
  { name: 'file', maxCount: 1 }
]);

module.exports = {
  UPLOAD_DIR,
  MAX_IMAGE_SIZE_BYTES: MAX_MEDIA_SIZE_BYTES,
  MAX_MEDIA_SIZE_BYTES,
  isVideoMimeType,
  uploadTemplateImage
};
