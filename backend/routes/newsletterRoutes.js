import express from 'express';
import { isSmtpConfigured, sendEmail } from '../services/mailService.js';
import NewsletterSubscriber from '../models/NewsletterSubscriber.js';

const router = express.Router();

router.post('/', async (req, res) => {
  if (typeof req.body?.email !== 'string') {
    return res.status(400).json({ message: 'A valid email is required' });
  }
  const email = req.body.email.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return res.status(400).json({ message: 'A valid email is required' });
  }

  let isNew = false;
  try {
    const existing = await NewsletterSubscriber.findOne({ email });
    if (existing) {
      await NewsletterSubscriber.updateOne({ email }, { $inc: { subscriptionCount: 1 } });
    } else {
      await NewsletterSubscriber.create({ email, subscriptionCount: 1 });
      isNew = true;
    }
  } catch (error) {
    if (error.code !== 11000) {
      console.error('Newsletter save failed:', error);
      return res.status(503).json({ message: 'Unable to save subscription' });
    }
  }

  if (isNew && isSmtpConfigured()) {
    const headers = process.env.UNSUBSCRIBE_EMAIL
      ? { 'List-Unsubscribe': `<mailto:${process.env.UNSUBSCRIBE_EMAIL}?subject=Unsubscribe>` }
      : undefined;
    void sendEmail({
      to: email,
      subject: 'Welcome to Jannat Collection',
      text: 'Thank you for subscribing to Jannat Collection.',
      headers,
    }).catch((error) => console.error('Newsletter email failed:', error.message));
  }

  return res.status(201).json({ message: 'Subscribed successfully' });
});

router.post('/unsubscribe', async (req, res) => {
  if (typeof req.body?.email !== 'string') {
    return res.status(400).json({ message: 'A valid email is required' });
  }
  const email = req.body.email.trim().toLowerCase();
  try {
    await NewsletterSubscriber.deleteOne({ email });
    return res.json({ message: 'Unsubscribed successfully' });
  } catch (error) {
    console.error('Newsletter unsubscribe failed:', error);
    return res.status(503).json({ message: 'Unable to unsubscribe' });
  }
});

export default router;
