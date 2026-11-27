import express from 'express';
import Complaint from '../models/Complaint.js';
import { optionalProtect, protect, adminOnly } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/', protect, adminOnly, async (req, res) => {
  const complaints = await Complaint.find().sort({ lastMessageAt: -1 }).populate('user', 'name email');
  return res.json(complaints);
});

router.get('/my-complaints', protect, async (req, res) => {
  const complaints = await Complaint.find({ user: req.user._id }).sort({ lastMessageAt: -1 });
  return res.json(complaints);
});

router.post('/', optionalProtect, async (req, res) => {
  const { name, email, subject, message } = req.body;
  if (typeof subject !== 'string' || typeof message !== 'string') {
    return res.status(400).json({ message: 'Subject and message are required' });
  }
  if (!req.user && (typeof name !== 'string' || typeof email !== 'string' ||
    !/^\S+@\S+\.\S+$/.test(email.trim()))) {
    return res.status(400).json({ message: 'Name and a valid email are required' });
  }
  if (subject.trim().length > 160 || message.trim().length > 4000) {
    return res.status(400).json({ message: 'Complaint content is too long' });
  }

  const complaint = await Complaint.create({
    user: req.user?._id || null,
    name: req.user?.name || name.trim(),
    email: req.user?.email || email.trim().toLowerCase(),
    subject: subject.trim(),
    status: 'open',
    messages: [{
      sender: req.user?._id,
      senderRole: req.user ? 'customer' : 'customer',
      text: message.trim(),
      readByCustomer: Boolean(req.user),
      readByAdmin: false,
    }],
    lastMessageAt: new Date(),
  });

  req.app.get('io')?.emit('complaint:updated', complaint);
  return res.status(201).json({ message: 'Complaint submitted successfully', complaint });
});

router.get('/:id', protect, adminOnly, async (req, res) => {
  const complaint = await Complaint.findById(req.params.id).populate('user', 'name email');
  if (!complaint) return res.status(404).json({ message: 'Complaint not found' });
  return res.json(complaint);
});

router.patch('/:id/status', protect, adminOnly, async (req, res) => {
  if (!['open', 'in review', 'resolved'].includes(req.body.status)) {
    return res.status(400).json({ message: 'Invalid complaint status' });
  }
  const complaint = await Complaint.findByIdAndUpdate(
    req.params.id,
    { status: req.body.status },
    { new: true, runValidators: true }
  );
  if (!complaint) return res.status(404).json({ message: 'Complaint not found' });
  req.app.get('io')?.emit('complaint:updated', complaint);
  return res.json(complaint);
});

router.patch('/:id/read', protect, adminOnly, async (req, res) => {
  const complaint = await Complaint.findById(req.params.id);
  if (!complaint) return res.status(404).json({ message: 'Complaint not found' });
  complaint.messages.forEach((message) => { message.readByAdmin = true; });
  await complaint.save();
  return res.json(complaint);
});

router.post('/:id/messages', protect, adminOnly, async (req, res) => {
  if (typeof req.body.message !== 'string' || !req.body.message.trim()) {
    return res.status(400).json({ message: 'Message is required' });
  }
  if (req.body.message.trim().length > 4000) {
    return res.status(400).json({ message: 'Message is too long' });
  }
  const complaint = await Complaint.findById(req.params.id);
  if (!complaint) return res.status(404).json({ message: 'Complaint not found' });
  complaint.messages.push({
    sender: req.user._id,
    senderRole: 'admin',
    text: req.body.message.trim(),
    readByCustomer: false,
    readByAdmin: true,
  });
  complaint.lastMessageAt = new Date();
  await complaint.save();
  req.app.get('io')?.emit('complaint:updated', complaint);
  return res.json(complaint);
});

export default router;
