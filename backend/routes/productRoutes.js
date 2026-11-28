import express from 'express';
import mongoose from 'mongoose';
import { getAllProducts, getProductById, createProduct, updateProduct, deleteProduct } from '../services/dataService.js';
import { protect, adminOnly, optionalProtect } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/', optionalProtect, async (req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    const includeInactive = req.query.includeInactive === 'true' && req.user?.role === 'admin';
    const result = await getAllProducts({ ...req.query, includeInactive });
    return res.json(result);
  } catch (error) {
    console.error('Fetch products failed:', error);
    if (error.status === 503) return res.status(503).json({ message: 'Database unavailable' });
    return res.status(500).json({ message: 'Failed to fetch products' });
  }
});

router.get('/:id', optionalProtect, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Product not found' });
    const includeInactive = req.query.includeInactive === 'true' && req.user?.role === 'admin';
    const product = await getProductById(req.params.id, { includeInactive });
    if (!product) return res.status(404).json({ message: 'Product not found' });
    return res.json(product);
  } catch (error) {
    console.error('Fetch product failed:', error);
    if (error.status === 503) return res.status(503).json({ message: 'Database unavailable' });
    return res.status(500).json({ message: 'Failed to fetch product' });
  }
});

router.post('/', protect, adminOnly, async (req, res) => {
  const { name, description, price, category, stock, images, featured, sizes, colors } = req.body ?? {};

  if (!name || !description || !price || !category
      || typeof name !== 'string' || typeof description !== 'string' || typeof category !== 'string'
      || !Number.isFinite(Number(price)) || Number(price) < 0
      || (stock !== undefined && (!Number.isInteger(Number(stock)) || Number(stock) < 0))
      || (images !== undefined && !Array.isArray(images))
      || (sizes !== undefined && !Array.isArray(sizes))
      || (colors !== undefined && !Array.isArray(colors))) {
    return res.status(400).json({ message: 'Invalid product data' });
  }

  try {
    const product = await createProduct({
      name,
      description,
      price,
      category,
      stock: stock || 0,
      images: images || [],
      featured: Boolean(featured),
      sizes: sizes || [],
      colors: colors || [],
      isActive: true,
    });

    return res.status(201).json(product);
  } catch (error) {
    console.error('Product creation failed:', error);
    return res.status(500).json({ message: 'Product creation failed' });
  }
});

router.put('/:id', protect, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Product not found' });
    const product = await updateProduct(req.params.id, req.body);
    if (!product) return res.status(404).json({ message: 'Product not found' });
    return res.json(product);
  } catch (error) {
    console.error('Update product failed:', error);
    return res.status(500).json({ message: 'Product update failed' });
  }
});

router.delete('/:id', protect, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Product not found' });
    const product = await deleteProduct(req.params.id);
    if (!product) return res.status(404).json({ message: 'Product not found' });
    return res.json({ message: 'Product deleted successfully' });
  } catch (error) {
    console.error('Delete product failed:', error);
    return res.status(500).json({ message: 'Product deletion failed' });
  }
});

export default router;
