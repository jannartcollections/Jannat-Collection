import express from 'express';
import { isSmtpConfigured, sendEmail } from '../services/mailService.js';
import NewsletterSubscriber from '../models/NewsletterSubscriber.js';

const router = express.Router();

router.post('/', async (req, res) => {
  if (typeof req.body.email !== 'string') {
    return res.status(400).json({ message: 'A valid email is required' });
  }
  const email = req.body.email.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return res.status(400).json({ message: 'A valid email is required' });
  }

  let subscriber = await NewsletterSubscriber.findOne({ email });
  if (!subscriber) {
    subscriber = await NewsletterSubscriber.create({ email, subscriptionCount: 1 });
  } else {
    subscriber.subscriptionCount = (subscriber.subscriptionCount || 0) + 1;
    await subscriber.save();
  }

  if (subscriber.subscriptionCount === 1 && isSmtpConfigured()) {
    void sendEmail({
      to: email,
      subject: 'Welcome to Jannat Collection',
      text: 'Thank you for subscribing to Jannat Collection.',
      headers: { 'List-Unsubscribe': `<mailto:${process.env.SMTP_USER}?subject=Unsubscribe>` },
    }).catch((error) => console.error('Newsletter email failed:', error.message));
  }

  return res.status(201).json({ message: 'Subscribed successfully' });
});

router.post('/unsubscribe', async (req, res) => {
  if (typeof req.body.email !== 'string') {
    return res.status(400).json({ message: 'A valid email is required' });
  }
  const email = req.body.email.trim().toLowerCase();
  await NewsletterSubscriber.deleteOne({ email });
  return res.json({ message: 'Unsubscribed successfully' });
});

export default router;
