import express from 'express';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import { protect } from '../middleware/authMiddleware.js';
import { isDbAvailable } from '../services/dataService.js';
import { generateToken } from '../utils/jwt.js';

const router = express.Router();

export const ensureDefaultAdmin = async () => {
  if (!isDbAvailable()) {
    console.warn('Skipping admin setup because MongoDB is unavailable.');
    return;
  }

  const email = typeof process.env.ADMIN_EMAIL === 'string' ? process.env.ADMIN_EMAIL.trim().toLowerCase() : '';
  const password = typeof process.env.ADMIN_PASSWORD === 'string' ? process.env.ADMIN_PASSWORD : '';
  if (!email || !password) {
    console.warn('ADMIN_EMAIL and ADMIN_PASSWORD are not set; skipping admin seeding.');
    return;
  }
  if (password.length < 12) {
    throw new Error('ADMIN_PASSWORD must be at least 12 characters');
  }

  const existingAdmin = await User.findOne({ email });
  if (!existingAdmin) {
    const hashedPassword = await bcrypt.hash(password, 12);
    await User.create({ name: 'Admin User', email, password: hashedPassword, role: 'admin' });
    console.log(`Admin account created for ${email}`);
  }
};

router.post('/register', async (req, res) => {
  const { name, email, password } = req.body;

  if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ message: 'Name, email and password are required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ message: 'Password must be at least 8 characters' });
  }
  const normalizedEmail = email.trim().toLowerCase();

  try {
    const existingUser = await User.findOne({ email: normalizedEmail });

    if (existingUser) {
      return res.status(400).json({ message: 'User already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      email: normalizedEmail,
      password: hashedPassword,
      role: 'customer',
    });

    return res.status(201).json({
      message: 'User registered successfully',
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        address: user.address,
        avatar: user.avatar,
        role: user.role,
      },
      token: generateToken(user._id, user.role),
    });
  } catch (error) {
    return res.status(500).json({ message: error.message || 'Registration failed' });
  }
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ message: 'Email and password are required' });
  }

  try {
    const user = await User.findOne({ email: email.trim().toLowerCase() });
    const dummyHash = '$2b$12$C6UzMDM.H6dfI/f/IKcEe.DydKq7yWkqQv9kU1l8Q7vXgDq2aZpF2';
    const isMatch = await bcrypt.compare(password, user?.password || dummyHash);
    if (!user || !isMatch) return res.status(401).json({ message: 'Invalid email or password' });
    if (user.suspended) return res.status(403).json({ message: 'This account has been suspended' });

    return res.json({
      message: 'Login successful',
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        address: user.address,
        avatar: user.avatar,
        role: user.role,
      },
      token: generateToken(user._id, user.role),
    });
  } catch (error) {
    return res.status(500).json({ message: error.message || 'Login failed' });
  }
});

router.get('/me', protect, async (req, res) => res.json({ user: req.user }));

router.patch('/profile', protect, async (req, res) => {
  const { name, phone, address, avatar } = req.body;

  if (!name?.trim()) {
    return res.status(400).json({ message: 'Name is required' });
  }

  try {
    const user = await User.findByIdAndUpdate(
      req.user._id,
      { name: name.trim(), phone: phone?.trim() || '', address: address?.trim() || '', avatar: avatar || '' },
      { new: true, runValidators: true }
    ).select('-password');

    return res.json({ message: 'Profile updated successfully', user });
  } catch (error) {
    return res.status(500).json({ message: error.message || 'Failed to update profile' });
  }
});

export default router;
