import express from 'express';
import path from 'path';
import fs from 'fs/promises';
import fsSync from 'fs';
import { fileURLToPath } from 'url';
import { v2 as cloudinary } from 'cloudinary';
import crypto from 'crypto';
import { protect } from '../middleware/authMiddleware.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

const isCloudinaryConfigured = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME
  && process.env.CLOUDINARY_API_KEY
  && process.env.CLOUDINARY_API_SECRET
);

const uploadsDir = path.join(__dirname, '..', 'public', 'uploads');
await fsSync.promises.mkdir(uploadsDir, { recursive: true });

const MAX_BYTES = 5 * 1024 * 1024;

const sniffImage = (buf) => {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', mime: 'image/png' };
  if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
};

const decodeImage = (file) => {
  const match = typeof file === 'string' && file.match(/^(?:data:image\/(?:png|jpe?g|webp);base64,)?([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error('invalid');
  const buf = Buffer.from(match[1], 'base64');
  const type = sniffImage(buf);
  if (!type || buf.length > MAX_BYTES) throw new Error('invalid');
  return { buf, type };
};

router.post('/', protect, async (req, res) => {
  try {
    const { buf, type } = decodeImage(req.body?.file);
    if (isCloudinaryConfigured) {
      cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
      });
      const result = await cloudinary.uploader.upload(
        `data:${type.mime};base64,${buf.toString('base64')}`,
        { folder: 'jannat-collection', resource_type: 'image' }
      );
      return res.status(201).json({ message: 'Image uploaded successfully', url: result.secure_url, filename: result.public_id, storage: 'cloudinary' });
    }

    const name = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${type.ext}`;
    await fs.writeFile(path.join(uploadsDir, name), buf, { flag: 'wx' });
    return res.status(201).json({ message: 'Image uploaded successfully', url: `/uploads/${name}`, filename: name, storage: 'local' });
  } catch {
    return res.status(400).json({ message: 'Invalid image upload' });
  }
});

export default router;
