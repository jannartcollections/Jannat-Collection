import jwt from 'jsonwebtoken';

export const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set and contain at least 32 characters');
  }
  return secret;
};

export const generateToken = (id, role) =>
  jwt.sign({ id, role }, getJwtSecret(), { expiresIn: '1d' });

export const verifyToken = (token) => jwt.verify(token, getJwtSecret());
