import express from 'express';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import { protect, adminOnly } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/my-orders', protect, async (req, res) => {
  try {
    const orders = await Order.find({ user: req.user._id }).sort({ createdAt: -1 });
    return res.json(orders);
  } catch (error) {
    console.error('Fetch my orders failed:', error);
    return res.status(500).json({ message: 'Failed to fetch orders' });
  }
});

router.get('/', protect, adminOnly, async (req, res) => {
  try {
    const orders = await Order.find().sort({ createdAt: -1 }).populate('user', 'name email');
    return res.json(orders);
  } catch (error) {
    console.error('Fetch all orders failed:', error);
    return res.status(500).json({ message: 'Failed to fetch all orders' });
  }
});

router.patch('/:id/status', protect, adminOnly, async (req, res) => {
  const { status, paymentStatus } = req.body ?? {};
  const allowedStatuses = ['pending', 'paid', 'shipped', 'delivered', 'cancelled'];
  const allowedPaymentStatuses = ['pending', 'paid', 'failed'];

  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Order not found' });
  if (status && !allowedStatuses.includes(status)) return res.status(400).json({ message: 'Invalid order status' });
  if (paymentStatus && !allowedPaymentStatuses.includes(paymentStatus)) return res.status(400).json({ message: 'Invalid payment status' });

  try {
    const existing = await Order.findById(req.params.id).select('paymentStatus status').lean();
    if (!existing) return res.status(404).json({ message: 'Order not found' });

    const updates = {};
    if (status) {
      if (existing.status === 'cancelled' && status !== 'cancelled') {
        return res.status(400).json({ message: 'A cancelled order status cannot be changed backwards' });
      }
      if (status === 'cancelled' && existing.status !== 'cancelled') {
        const claimed = await Order.findOneAndUpdate(
          { _id: req.params.id, stockDecremented: true },
          { $set: { stockDecremented: false } }
        );
        if (claimed) {
          for (const item of claimed.items) {
            await Product.updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } });
          }
        }
      }
      updates.status = status;
    }
    if (paymentStatus) {
      if (existing.paymentStatus === 'paid' && paymentStatus !== 'paid') {
        return res.status(400).json({ message: 'A paid order cannot be marked unpaid' });
      }
      updates.paymentStatus = paymentStatus;
    }

    const order = await Order.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true }).populate('user', 'name email');
    return res.json(order);
  } catch (error) {
    console.error('Update order failed:', error);
    return res.status(500).json({ message: 'Failed to update order' });
  }
});

export default router;
