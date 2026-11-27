import Product from '../models/Product.js';

let dbAvailable = false;

export const setDbAvailable = (available) => {
  dbAvailable = available;
};

export const isDbAvailable = () => dbAvailable;

export const getAllProducts = async ({ page = 1, limit = 24 } = {}) => {
  if (!dbAvailable) throw new Error('Database unavailable');
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 24));
  const [products, total] = await Promise.all([
    Product.find({ isActive: true })
      .select('name description price category stock images featured sizes colors isActive createdAt')
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    Product.countDocuments({ isActive: true }),
  ]);
  return { products, pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) } };
};

export const getProductById = async (id) => {
  if (!dbAvailable) throw new Error('Database unavailable');
  return Product.findById(id).lean();
};

export const createProduct = async (productData) => {
  if (!dbAvailable) throw new Error('Database unavailable');
  return Product.create(productData);
};

export const updateProduct = async (id, productData) => {
  if (!dbAvailable) throw new Error('Database unavailable');
  return Product.findByIdAndUpdate(id, productData, { new: true, runValidators: true });
};

export const deleteProduct = async (id) => {
  if (!dbAvailable) throw new Error('Database unavailable');
  return Product.findByIdAndDelete(id);
};
