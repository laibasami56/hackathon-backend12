const multer = require('multer'), path = require('path'), fs = require('fs');
const cloudinary = require('cloudinary').v2;
const { ApiError } = require('../utils/helpers');
const ok = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
exports.upload = multer({
  storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, f, cb) => ok.includes(f.mimetype) ? cb(null, true) : cb(new ApiError(400, 'Only JPG, PNG, WEBP or PDF files up to 5MB are allowed'))
});
const cloudOn = () => process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET;
// Uploads to Cloudinary when configured, otherwise saves to ./uploads (local dev only)
exports.saveFile = (file, folder = 'sahulat') => new Promise((resolve, reject) => {
  if (cloudOn()) {
    cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
    cloudinary.uploader.upload_stream({ folder, resource_type: 'auto' }, (e, r) => e ? reject(e) : resolve(r.secure_url)).end(file.buffer);
  } else {
    const dir = path.join(__dirname, '..', 'uploads'); fs.mkdirSync(dir, { recursive: true });
    const name = Date.now() + '-' + Math.random().toString(36).slice(2, 8) + path.extname(file.originalname);
    fs.writeFileSync(path.join(dir, name), file.buffer); resolve('/uploads/' + name);
  }
});
