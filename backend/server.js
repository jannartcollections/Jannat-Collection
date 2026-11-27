import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer } from 'http';
import { Server } from 'socket.io';
import connectDB from './config/db.js';
import { verifySmtpConnection } from './services/mailService.js';
import authRoutes, { ensureDefaultAdmin } from './routes/authRoutes.js';
import productRoutes from './routes/productRoutes.js';
import orderRoutes from './routes/orderRoutes.js';
import complaintRoutes from './routes/complaintRoutes.js';
import paystackRoutes from './routes/paystackRoutes.js';
import newsletterRoutes from './routes/newsletterRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import customerRoutes from './routes/customerRoutes.js';
import configRoutes from './routes/configRoutes.js';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { getJwtSecret } from './utils/jwt.js';
import { isDbAvailable } from './services/dataService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '.env') });

const app = express();

const parseAllowedOrigins = (value = '') => value
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)
  .map((item) => item.replace(/\/+$/, ''));

const allowedOrigins = [
  ...parseAllowedOrigins(process.env.CLIENT_URL),
  ...parseAllowedOrigins(process.env.ADMIN_URL),
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'https://jannat-collection.vercel.app',
  'https://jannat-collection-admin.vercel.app',
];

const uniqueAllowedOrigins = [...new Set(allowedOrigins)];

const isAllowedOrigin = (origin) => {
  if (!origin) return true;
  if (process.env.NODE_ENV === 'production') {
    return uniqueAllowedOrigins.includes(origin);
  }
  return uniqueAllowedOrigins.includes(origin) || origin === 'http://localhost:5173';
};

const corsOptions = {
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
      return;
    }

    callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

const startServer = (port) => {
  const server = createServer(app);
  const io = new Server(server, {
    cors: {
      origin: (origin, callback) => {
        if (isAllowedOrigin(origin)) {
          callback(null, true);
          return;
        }

        callback(new Error(`Origin ${origin} not allowed by Socket.IO CORS`));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });
  app.set('io', io);

  io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);
    socket.on('disconnect', () => {
      console.log('Client disconnected:', socket.id);
    });
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`Backend running on port ${port}`);
  });
};

const preferredPort = Number(process.env.PORT) || 5001;

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: process.env.NODE_ENV === 'production' ? undefined : false,
}));
app.use(cors(corsOptions));
app.use(express.json({
  limit: '10mb',
  verify: (req, res, buffer) => {
    req.rawBody = buffer;
  },
}));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

app.use('/uploads', (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
const strictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
app.use(globalLimiter);

// Serve static files from public directory
app.use(express.static(path.join(__dirname, 'public')));

const initializeApp = async () => {
  app.get('/api/health', (req, res) => {
    res.json({
      status: isDbAvailable() ? 'ok' : 'degraded',
      database: isDbAvailable() ? 'connected' : 'unavailable',
      timestamp: new Date().toISOString(),
    });
  });

  getJwtSecret();
  try {
    await connectDB();
  } catch (error) {
    console.error(`Database startup failed: ${error.message}`);
  }
  await ensureDefaultAdmin();
  await verifySmtpConnection();

  app.use('/api', (req, res, next) => {
    if (req.path === '/health') return next();
    if (!isDbAvailable()) return res.status(503).json({ message: 'Database unavailable' });
    return next();
  });

  app.use('/api/auth/login', strictLimiter);
  app.use('/api/auth/register', strictLimiter);
  app.use('/api/newsletter', strictLimiter);
  app.use('/api/complaints', strictLimiter);
  app.use('/api/orders', strictLimiter);
  app.use('/api/auth', authRoutes);
  app.use('/api/products', productRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/complaints', complaintRoutes);
  app.use('/api/paystack', paystackRoutes);
  app.use('/api/newsletter', newsletterRoutes);
  app.use('/api/upload', uploadRoutes);
  app.use('/api/customers', customerRoutes);
  app.use('/api/config', configRoutes);

  app.use('/uploads', express.static(path.join(__dirname, 'public', 'uploads')));

  startServer(preferredPort);
};

initializeApp();
