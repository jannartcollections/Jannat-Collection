import express from 'express';
import mongoose from 'mongoose';
import Complaint from '../models/Complaint.js';
import { protect, adminOnly, optionalProtect } from '../middleware/authMiddleware.js';

const router = express.Router();
const isString = (value) => typeof value === 'string';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUSES = ['open', 'in review', 'resolved'];

const toClient = (doc) => {
  const complaint = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(complaint._id),
    _id: complaint._id,
    user: complaint.user || null,
    name: complaint.name,
    email: complaint.email || '',
    subject: complaint.subject,
    message: complaint.messages?.[0]?.text || '',
    status: complaint.status,
    messages: complaint.messages || [],
    createdAt: complaint.createdAt,
    lastMessageAt: complaint.lastMessageAt,
  };
};

router.get('/', protect, adminOnly, async (req, res) => {
  try {
    const items = await Complaint.find().sort({ lastMessageAt: -1 }).limit(500).lean();
    return res.json(items.map(toClient));
  } catch (error) {
    console.error('Fetch complaints failed:', error);
    return res.status(500).json({ message: 'Failed to fetch complaints' });
  }
});

router.get('/my-complaints', protect, async (req, res) => {
  try {
    const items = await Complaint.find({ user: req.user._id }).sort({ lastMessageAt: -1 }).limit(200).lean();
    return res.json(items.map(toClient));
  } catch (error) {
    console.error('Fetch my complaints failed:', error);
    return res.status(500).json({ message: 'Failed to fetch complaints' });
  }
});

router.post('/', optionalProtect, async (req, res) => {
  const { name, email, subject, message } = req.body ?? {};
  if (!isString(subject) || !isString(message) || !subject.trim() || !message.trim()) {
    return res.status(400).json({ message: 'Subject and message are required' });
  }
  if (!req.user && (!isString(name) || !name.trim() || !isString(email) || !EMAIL_RE.test(email.trim()))) {
    return res.status(400).json({ message: 'Name and a valid email are required' });
  }
  if (subject.trim().length > 160 || message.trim().length > 4000) {
    return res.status(400).json({ message: 'Complaint content is too long' });
  }
  try {
    const complaint = await Complaint.create({
      user: req.user?._id || null,
      name: req.user?.name || name.trim().slice(0, 120),
      email: req.user?.email || email.trim().toLowerCase(),
      subject: subject.trim().slice(0, 160),
      messages: [{ sender: req.user?._id || null, senderRole: 'customer', text: message.trim().slice(0, 4000), readByCustomer: true }],
    });
    req.app.get('io')?.to('admins').emit('complaint:updated', toClient(complaint));
    return res.status(201).json({ message: 'Complaint submitted successfully', complaint: toClient(complaint) });
  } catch (error) {
    console.error('Create complaint failed:', error);
    return res.status(500).json({ message: 'Failed to submit complaint' });
  }
});

router.get('/:id', protect, adminOnly, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Complaint not found' });
  try {
    const complaint = await Complaint.findById(req.params.id).populate('user', 'name email');
    if (!complaint) return res.status(404).json({ message: 'Complaint not found' });
    return res.json(toClient(complaint));
  } catch (error) {
    console.error('Fetch complaint failed:', error);
    return res.status(500).json({ message: 'Failed to fetch complaint' });
  }
});

router.patch('/:id/status', protect, adminOnly, async (req, res) => {
  const { status } = req.body ?? {};
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Complaint not found' });
  if (!STATUSES.includes(status)) return res.status(400).json({ message: 'Invalid complaint status' });
  try {
    const complaint = await Complaint.findByIdAndUpdate(req.params.id, { status }, { new: true, runValidators: true });
    if (!complaint) return res.status(404).json({ message: 'Complaint not found' });
    req.app.get('io')?.to('admins').emit('complaint:updated', toClient(complaint));
    return res.json(toClient(complaint));
  } catch (error) {
    console.error('Update complaint failed:', error);
    return res.status(500).json({ message: 'Failed to update complaint' });
  }
});

router.patch('/:id/read', protect, adminOnly, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Complaint not found' });
  try {
    const complaint = await Complaint.findById(req.params.id);
    if (!complaint) return res.status(404).json({ message: 'Complaint not found' });
    complaint.messages.forEach((message) => { message.readByAdmin = true; });
    await complaint.save();
    return res.json(toClient(complaint));
  } catch (error) {
    console.error('Mark complaint read failed:', error);
    return res.status(500).json({ message: 'Failed to mark complaint as read' });
  }
});

const replyToComplaint = async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message : '';
  if (!message.trim()) return res.status(400).json({ message: 'Message is required' });
  if (message.trim().length > 4000) return res.status(400).json({ message: 'Message is too long' });
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Complaint not found' });
  try {
    const complaint = await Complaint.findById(req.params.id);
    if (!complaint) return res.status(404).json({ message: 'Complaint not found' });
    complaint.messages.push({ sender: req.user._id, senderRole: 'admin', text: message.trim(), readByCustomer: false, readByAdmin: true });
    complaint.lastMessageAt = new Date();
    await complaint.save();
    req.app.get('io')?.to('admins').emit('complaint:updated', toClient(complaint));
    return res.json(toClient(complaint));
  } catch (error) {
    console.error('Reply to complaint failed:', error);
    return res.status(500).json({ message: 'Failed to reply to complaint' });
  }
};

router.post('/:id/reply', protect, adminOnly, replyToComplaint);
router.post('/:id/messages', protect, adminOnly, replyToComplaint);

export default router;
