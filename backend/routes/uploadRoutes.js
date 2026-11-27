import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { v2 as cloudinary } from 'cloudinary';
import crypto from 'crypto';
import { protect, adminOnly } from '../middleware/authMiddleware.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

const isCloudinaryConfigured = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
);

// Ensure uploads directory exists for local fallback
const uploadsDir = path.join(__dirname, '..', 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const decodeBase64Image = (file) => {
  if (!file || typeof file !== 'string') {
    throw new Error('File data is required');
  }

  const match = typeof file === 'string' ? file.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\r\n]+)$/) : null;
  if (match) return { buffer: Buffer.from(match[2], 'base64'), mimeType: match[1] };
  throw new Error('Invalid image data');
};

const validateImage = ({ buffer, mimeType }) => {
  if (buffer.length > 5 * 1024 * 1024) throw new Error('Image exceeds 5 MB');
  const jpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const webp = buffer.length >= 12 && buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP';
  const detected = jpeg ? 'image/jpeg' : png ? 'image/png' : webp ? 'image/webp' : null;
  if (!detected || detected !== mimeType) throw new Error('Only real JPEG, PNG, or WEBP images are allowed');
  return detected;
};

router.post('/', protect, adminOnly, async (req, res) => {
  try {
    const { file } = req.body;

    if (!file) {
      return res.status(400).json({ message: 'File data is required' });
    }

    const decoded = decodeBase64Image(file);
    const mimeType = validateImage(decoded);
    const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/png' ? 'png' : 'webp';
    const randomName = `${Date.now()}-${crypto.randomBytes(12).toString('hex')}.${extension}`;

    if (isCloudinaryConfigured) {
      cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
      });
      const uploadResult = await cloudinary.uploader.upload(
        `data:${mimeType};base64,${decoded.buffer.toString('base64')}`,
        {
          folder: 'jannat-collection',
          resource_type: 'image',
          use_filename: false,
          unique_filename: true,
          overwrite: false,
          public_id: randomName.replace(/\.[^/.]+$/, ''),
        }
      );

      return res.status(201).json({
        message: 'Image uploaded successfully',
        url: uploadResult.secure_url,
        filename: uploadResult.public_id,
        storage: 'cloudinary',
      });
    }

    const filePath = path.resolve(uploadsDir, randomName);
    const resolvedUploadsDir = path.resolve(uploadsDir);
    if (!filePath.startsWith(`${resolvedUploadsDir}${path.sep}`)) {
      return res.status(400).json({ message: 'Invalid upload path' });
    }

    fs.writeFileSync(filePath, decoded.buffer);

    return res.status(201).json({
      message: 'Image uploaded successfully',
      url: `/uploads/${randomName}`,
      filename: randomName,
      storage: 'local',
    });
  } catch (error) {
    console.error('Upload error:', error);
    return res.status(500).json({ message: error.message || 'Upload failed' });
  }
});

export default router;
