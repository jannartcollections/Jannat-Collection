import mongoose from 'mongoose';
import Product from '../models/Product.js';

let dbAvailable = false;

export const setDbAvailable = (available) => {
  dbAvailable = available;
};

export const isDbAvailable = () => dbAvailable;

const requireDatabase = () => {
  if (!dbAvailable) {
    const error = new Error('Database unavailable');
    error.status = 503;
    throw error;
  }
};

export const PRODUCT_FIELDS = ['name', 'description', 'price', 'category', 'stock', 'images', 'featured', 'sizes', 'colors', 'isActive'];
export const pickProductFields = (body = {}) =>
  Object.fromEntries(PRODUCT_FIELDS.filter((key) => key in body).map((key) => [key, body[key]]));

export const getAllProducts = async ({ includeInactive = false, page, limit } = {}) => {
  requireDatabase();
  const query = Product.find(includeInactive ? {} : { isActive: true }).sort({ createdAt: -1, _id: -1 }).lean();
  if (limit) {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 24), 100);
    const safePage = Math.max(1, Number(page) || 1);
    query.skip((safePage - 1) * safeLimit).limit(safeLimit);
  }
  return query;
};

export const getProductById = async (id, { includeInactive = false } = {}) => {
  requireDatabase();
  if (!mongoose.isValidObjectId(id)) return null;
  return Product.findOne({ _id: id, ...(includeInactive ? {} : { isActive: true }) }).lean();
};

export const createProduct = (data) => {
  requireDatabase();
  return Product.create(pickProductFields(data));
};

export const updateProduct = async (id, data) => {
  requireDatabase();
  return mongoose.isValidObjectId(id)
    ? Product.findByIdAndUpdate(id, pickProductFields(data), { new: true, runValidators: true })
    : null;
};

export const deleteProduct = async (id) => {
  requireDatabase();
  return mongoose.isValidObjectId(id) ? Product.findByIdAndDelete(id) : null;
};
