import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import SystemConfig from '../models/SystemConfig.js';
import { optionalProtect } from '../middleware/authMiddleware.js';

const router = express.Router();

class OrderError extends Error {}

const paystackRequest = async (path, options = {}) => {
  const response = await fetch(`https://api.paystack.co${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      'Content-Type': 'application/json',
    },
  });
  const data = await response.json();
  if (!response.ok || !data.status) throw new Error(data.message || 'Paystack request failed');
  return data.data;
};

const calculateOrder = async (items, state) => {
  if (!Array.isArray(items) || !items.length || items.length > 50) throw new OrderError('At least one valid item is required');
  if (typeof state !== 'string' || !state.trim()) throw new OrderError('Delivery state is required');

  const quantities = new Map();
  for (const item of items) {
    const id = String(item?.productId ?? '');
    const quantity = Number(item?.quantity);
    if (!mongoose.isValidObjectId(id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      throw new OrderError('One or more cart items are invalid');
    }
    quantities.set(id, (quantities.get(id) || 0) + quantity);
  }

  const products = await Product.find({ _id: { $in: [...quantities.keys()] }, isActive: true });
  const productMap = new Map(products.map((product) => [String(product._id), product]));
  const normalizedItems = [...quantities.entries()].map(([id, quantity]) => {
    const product = productMap.get(id);
    if (!product || quantity > product.stock) throw new OrderError('One or more products are unavailable');
    return { productId: product._id, name: product.name, price: product.price, quantity };
  });

  const subtotal = normalizedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const config = await SystemConfig.findOne({ key: 'default' }).lean();
  const rate = (config?.shippingRates || []).find((item) => item.state.toLowerCase() === state.trim().toLowerCase());
  if (!rate) throw new OrderError('Delivery is not currently available in the selected state');
  const shippingFee = Number(rate.fee);
  return { items: normalizedItems, subtotal, shippingFee, total: subtotal + shippingFee };
};

const markOrderPaid = async (order) => {
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, stockDecremented: { $ne: true }, paymentStatus: { $ne: 'paid' } },
    [{ $set: {
      paymentStatus: 'paid',
      status: { $cond: [{ $eq: ['$status', 'pending'] }, 'paid', '$status'] },
      stockDecremented: { $ne: ['$status', 'cancelled'] },
    } }],
    { new: true }
  );
  if (!updated) return order;

  if (!updated.stockDecremented) {
    console.warn(`Payment received for cancelled order ${updated._id}: refund the customer manually`);
    return updated;
  }

  for (const item of updated.items) {
    const result = await Product.updateOne(
      { _id: item.productId, stock: { $gte: item.quantity } },
      { $inc: { stock: -item.quantity } }
    );
    if (!result.modifiedCount) {
      console.warn(`Stock shortfall for product ${item.productId} on order ${updated._id}: handle manually`);
    }
  }
  return updated;
};

router.post('/initialize', optionalProtect, async (req, res) => {
  const { email, customer, items } = req.body ?? {};
  const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
  const cleanEmail = clean(email, 160).toLowerCase();
  const cleanCustomer = {
    name: clean(customer?.name, 120),
    phone: clean(customer?.phone, 40),
    address: clean(customer?.address, 300),
    state: clean(customer?.state, 80),
    email: cleanEmail,
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !cleanCustomer.name || !cleanCustomer.phone || !cleanCustomer.address || !cleanCustomer.state) {
    return res.status(400).json({ message: 'Email, name, phone, delivery address and state are required' });
  }
  if (!process.env.PAYSTACK_SECRET_KEY || process.env.PAYSTACK_SECRET_KEY.startsWith('your_')) {
    return res.status(503).json({ message: 'Payments are not configured' });
  }

  try {
    const orderData = await calculateOrder(items, cleanCustomer.state);
    const paymentAmount = Math.round(orderData.total * 100);
    const order = await Order.create({
      user: req.user?._id || null,
      customer: cleanCustomer,
      ...orderData,
      total: orderData.total,
      paymentAmount,
      paymentCurrency: 'NGN',
    });
    const payment = await paystackRequest('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email: cleanEmail,
        amount: paymentAmount,
        currency: 'NGN',
        callback_url: `${(process.env.PAYSTACK_CALLBACK_URL || process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '')}/payment/callback`,
        metadata: { orderId: String(order._id) },
      }),
    });
    order.paymentReference = payment.reference;
    await order.save();
    return res.status(201).json({ authorization_url: payment.authorization_url, reference: payment.reference, orderId: order._id });
  } catch (error) {
    if (error instanceof OrderError) return res.status(400).json({ message: error.message });
    console.error('Payment initialization failed:', error);
    return res.status(502).json({ message: 'Payment initialization failed' });
  }
});

router.get('/verify/:reference', async (req, res) => {
  const { reference } = req.params;
  if (typeof reference !== 'string' || !reference.trim() || !/^[A-Za-z0-9_.=-]{1,100}$/.test(reference)) {
    return res.status(400).json({ verified: false, message: 'Invalid payment reference' });
  }
  try {
    const order = await Order.findOne({ paymentReference: reference });
    if (!order) return res.status(404).json({ verified: false, message: 'Order not found' });
    if (order.paymentStatus === 'paid') {
      return res.json({ verified: true, orderId: String(order._id), status: order.status });
    }

    const payment = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
    if (payment.currency !== order.paymentCurrency || Number(payment.amount) !== order.paymentAmount) {
      return res.status(400).json({ verified: false, message: 'Payment details do not match the order' });
    }
    const verified = payment.status === 'success';
    const current = verified ? await markOrderPaid(order) : order;
    return res.json({ verified, orderId: String(current._id), status: current.status });
  } catch (error) {
    console.error('Payment verification failed:', error);
    return res.status(400).json({ verified: false, message: 'Payment verification failed' });
  }
});

router.post('/webhook', async (req, res) => {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret || !req.rawBody) return res.sendStatus(401);
  const signature = req.headers['x-paystack-signature'];
  const expected = crypto.createHmac('sha512', secret).update(req.rawBody).digest('hex');
  if (typeof signature !== 'string' || signature.length !== expected.length
      || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    return res.sendStatus(401);
  }
  const { event, data } = req.body ?? {};
  const reference = data?.reference;
  if (typeof reference !== 'string' || !reference.trim() || !/^[A-Za-z0-9_.=-]{1,100}$/.test(reference)) {
    return res.sendStatus(400);
  }
  try {
    const order = await Order.findOne({ paymentReference: reference });
    if (order && data.currency === order.paymentCurrency && Number(data.amount) === order.paymentAmount) {
      if (event === 'charge.success') {
        await markOrderPaid(order);
      } else if (event === 'charge.failed' && order.paymentStatus !== 'paid') {
        await Order.updateOne({ _id: order._id, paymentStatus: { $ne: 'paid' } }, { $set: { paymentStatus: 'failed' } });
      }
    }
    return res.sendStatus(200);
  } catch (error) {
    console.error('Paystack webhook error:', error);
    return res.sendStatus(500);
  }
});

export default router;
