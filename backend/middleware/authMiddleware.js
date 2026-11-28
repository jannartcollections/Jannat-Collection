import User from '../models/User.js';
import { verifyToken } from '../utils/jwt.js';

const getBearerToken = (req) => {
  const header = req.headers.authorization;
  return header && header.startsWith('Bearer ') ? header.split(' ')[1] : null;
};

const loadUser = async (token) => {
  const decoded = verifyToken(token);
  return User.findById(decoded.id).select('-password -avatar');
};

export const protect = async (req, res, next) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ message: 'Not authorized, token missing' });
  try {
    const user = await loadUser(token);
    if (!user) return res.status(401).json({ message: 'Not authorized' });
    if (user.suspended) return res.status(403).json({ message: 'This account has been suspended' });
    req.user = user;
    return next();
  } catch {
    return res.status(401).json({ message: 'Not authorized, invalid token' });
  }
};

export const optionalProtect = async (req, res, next) => {
  const token = getBearerToken(req);
  if (!token) return next();
  try {
    const user = await loadUser(token);
    if (user?.suspended) return res.status(403).json({ message: 'This account has been suspended' });
    if (user) req.user = user;
  } catch { /* invalid token: continue as anonymous */ }
  return next();
};

export const adminOnly = (req, res, next) => {
  if (req.user && req.user.role === 'admin') return next();
  return res.status(403).json({ message: 'Access denied. Admin only.' });
};
