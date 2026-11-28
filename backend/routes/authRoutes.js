import express from 'express';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import { protect } from '../middleware/authMiddleware.js';
import { isDbAvailable } from '../services/dataService.js';
import { signToken } from '../utils/jwt.js';

const router = express.Router();

const isString = (value) => typeof value === 'string';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const LEGACY_ADMIN = { email: 'admin@jannatcollection.com', password: 'admin123' };

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  address: user.address,
  avatar: user.avatar,
  role: user.role,
});

export const ensureDefaultAdmin = async () => {
  if (!isDbAvailable()) return;
  try {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    const passwordOk = Boolean(password && password.length >= 12);
    let envAdminReady = false;

    if (email && passwordOk) {
      const existing = await User.findOne({ email });
      if (!existing) {
        await User.create({
          name: process.env.ADMIN_NAME || 'Store Admin',
          email,
          password: await bcrypt.hash(password, 12),
          role: 'admin',
        });
        console.log('Admin account created from ADMIN_EMAIL');
        envAdminReady = true;
      } else {
        envAdminReady = existing.role === 'admin' && !existing.suspended;
      }
    } else {
      console.warn('ADMIN_EMAIL / ADMIN_PASSWORD (12+ chars) not set: no admin account is seeded.');
    }

    const legacy = await User.findOne({ email: LEGACY_ADMIN.email });
    if (legacy && await bcrypt.compare(LEGACY_ADMIN.password, legacy.password)) {
      if (email === LEGACY_ADMIN.email && passwordOk) {
        legacy.password = await bcrypt.hash(password, 12);
        legacy.role = 'admin';
        legacy.suspended = false;
        await legacy.save();
        console.warn('Legacy admin password replaced from ADMIN_PASSWORD.');
      } else if (envAdminReady) {
        legacy.suspended = true;
        await legacy.save();
        console.warn('SECURITY: legacy default admin was suspended.');
      } else {
        console.error('SECURITY: legacy default admin still uses the public password. Set ADMIN_EMAIL and ADMIN_PASSWORD and restart.');
      }
    }

    const admins = await User.find({ role: 'admin' }).select('email suspended').lean();
    console.warn(`Admin accounts (${admins.length}): ${admins.map((admin) => admin.email).join(', ')}. Remove unknown accounts.`);
  } catch (error) {
    console.error('Admin setup failed:', error.message);
  }
};

router.post('/register', async (req, res) => {
  const { name, email, password } = req.body ?? {};
  if (!isString(name) || !isString(email) || !isString(password) || !name.trim() || !EMAIL_RE.test(email.trim())) {
    return res.status(400).json({ message: 'A name, a valid email and a password are required' });
  }
  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ message: 'Password must be 8 to 72 characters' });
  }
  try {
    const normalizedEmail = email.trim().toLowerCase();
    if (await User.findOne({ email: normalizedEmail })) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }
    const user = await User.create({
      name: name.trim().slice(0, 100),
      email: normalizedEmail,
      password: await bcrypt.hash(password, 10),
      role: 'customer',
    });
    return res.status(201).json({ message: 'User registered successfully', user: publicUser(user), token: signToken(user._id, user.role) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'An account with this email already exists' });
    console.error('Register failed:', error);
    return res.status(500).json({ message: 'Registration failed' });
  }
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body ?? {};
  if (!isString(email) || !isString(password) || !email.trim() || !password) {
    return res.status(400).json({ message: 'Email and password are required' });
  }
  try {
    const user = await User.findOne({ email: email.trim().toLowerCase() });
    const passwordMatches = await bcrypt.compare(password, user?.password || DUMMY_HASH);
    if (!user || !passwordMatches) return res.status(401).json({ message: 'Invalid email or password' });
    if (user.suspended) return res.status(403).json({ message: 'This account has been suspended' });
    return res.json({ message: 'Login successful', user: publicUser(user), token: signToken(user._id, user.role) });
  } catch (error) {
    console.error('Login failed:', error);
    return res.status(500).json({ message: 'Login failed' });
  }
});

router.get('/me', protect, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('-password');
    return res.json({ user });
  } catch (error) {
    console.error('Fetch profile failed:', error);
    return res.status(500).json({ message: 'Failed to load profile' });
  }
});

router.patch('/profile', protect, async (req, res) => {
  const { name, phone, address, avatar } = req.body ?? {};
  if (!isString(name) || !name.trim()) return res.status(400).json({ message: 'Name is required' });
  if ((phone !== undefined && !isString(phone)) || (address !== undefined && !isString(address))) {
    return res.status(400).json({ message: 'Invalid phone or address' });
  }
  if (avatar !== undefined && (!isString(avatar) || avatar.length > 500 || (avatar && !/^(https:\/\/|\/uploads\/)/i.test(avatar)))) {
    return res.status(400).json({ message: 'Avatar must be an uploaded image URL' });
  }
  try {
    const update = {
      name: name.trim().slice(0, 100),
      phone: (phone || '').trim().slice(0, 40),
      address: (address || '').trim().slice(0, 300),
    };
    if (avatar !== undefined) update.avatar = avatar;
    const user = await User.findByIdAndUpdate(req.user._id, update, { new: true, runValidators: true }).select('-password');
    return res.json({ message: 'Profile updated successfully', user });
  } catch (error) {
    console.error('Profile update failed:', error);
    return res.status(500).json({ message: 'Failed to update profile' });
  }
});

export default router;
