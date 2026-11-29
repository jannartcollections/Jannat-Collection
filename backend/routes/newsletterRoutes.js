import express from 'express';
import crypto from 'crypto';
import { isSmtpConfigured, sendEmail } from '../services/mailService.js';
import { welcomeEmailHtml } from '../services/emailTemplates.js';
import NewsletterSubscriber from '../models/NewsletterSubscriber.js';
import { getJwtSecret } from '../utils/jwt.js';

const router = express.Router();

export const unsubscribeToken = (email) =>
  crypto.createHmac('sha256', getJwtSecret()).update(`unsubscribe:${email}`).digest('hex');

const tokenMatches = (email, token) => {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return false;
  const expected = unsubscribeToken(email);
  return crypto.timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(expected, 'hex'));
};

const doUnsubscribe = async (rawEmail, token, res, asHtml) => {
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!email || !tokenMatches(email, token)) {
    return asHtml
      ? res.status(400).send('This unsubscribe link is invalid.')
      : res.status(400).json({ message: 'Invalid unsubscribe request' });
  }
  try {
    await NewsletterSubscriber.deleteOne({ email });
    return asHtml
      ? res.send('You have been unsubscribed.')
      : res.json({ message: 'Unsubscribed successfully' });
  } catch (error) {
    console.error('Newsletter unsubscribe failed:', error);
    return asHtml
      ? res.status(503).send('Please try again later.')
      : res.status(503).json({ message: 'Unable to unsubscribe' });
  }
};

const sendWelcomeEmail = async ({ email, clientUrl, unsubscribeUrl, headers }) => {
  try {
    await sendEmail({
      to: email,
      replyTo: process.env.SMTP_FROM,
      subject: 'Welcome to Jannat Collection',
      text: `You received this email because you subscribed to Jannat Collection. Discover refined essentials and effortless elegance at ${clientUrl}.`,
      headers,
      html: welcomeEmailHtml({ clientUrl, unsubscribeUrl }),
    });
  } catch (error) {
    console.error('Newsletter welcome email failed:', error);
  }
};

const sendAdminNotification = async (email) => {
  try {
    await sendEmail({
      to: process.env.SMTP_ADMIN_EMAIL,
      subject: 'New newsletter subscriber',
      text: `${email} subscribed to the Jannat Collection newsletter.`,
    });
  } catch (error) {
    console.error('Admin newsletter notification failed:', error);
  }
};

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
    const base = (process.env.API_PUBLIC_URL || '').replace(/\/$/, '');
    const unsubscribeUrl = base
      ? `${base}/api/newsletter/unsubscribe?email=${encodeURIComponent(email)}&token=${unsubscribeToken(email)}`
      : '';
    const unsubscribeEmail = (process.env.UNSUBSCRIBE_EMAIL || '').trim();
    const unsubscribeHeader = unsubscribeUrl
      ? `<${unsubscribeUrl}>`
      : unsubscribeEmail
        ? `<mailto:${encodeURIComponent(unsubscribeEmail)}?subject=Unsubscribe>`
        : '';
    const headers = unsubscribeHeader ? { 'List-Unsubscribe': unsubscribeHeader } : undefined;
    const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

    void sendWelcomeEmail({ email, clientUrl, unsubscribeUrl, headers });
    if (process.env.SMTP_ADMIN_EMAIL) void sendAdminNotification(email);
  }

  return res.status(201).json({ message: 'Subscribed successfully' });
});

router.get('/unsubscribe', (req, res) =>
  doUnsubscribe(req.query.email, req.query.token, res, true));

router.post('/unsubscribe', (req, res) =>
  doUnsubscribe(req.body?.email, req.body?.token, res, false));

export default router;
