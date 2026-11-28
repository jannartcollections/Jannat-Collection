import jwt from 'jsonwebtoken';

export const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long');
  }
  return secret;
};

export const signToken = (id, role) =>
  jwt.sign({ id, role }, getJwtSecret(), { algorithm: 'HS256', expiresIn: process.env.JWT_EXPIRES_IN || '1d' });

export const verifyToken = (token) =>
  jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
