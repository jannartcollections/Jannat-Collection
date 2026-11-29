import './config/env.js'; // must stay the FIRST import so env vars exist for all other modules
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer } from 'http';
import { Server } from 'socket.io';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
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
import { getJwtSecret } from './utils/jwt.js';
import { isDbAvailable } from './services/dataService.js';
import { verifyToken } from './utils/jwt.js';
import User from './models/User.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';

// Fail fast if JWT_SECRET is missing or weak (getJwtSecret throws).
getJwtSecret();

const app = express();
app.set('trust proxy', 1); // Render sits behind one proxy; needed for correct client IPs and rate limits

/* ---------- CORS ---------- */
const parseAllowedOrigins = (value = '') => value
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)
  .map((item) => item.replace(/\/+$/, ''));

const devOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
];

const uniqueAllowedOrigins = [...new Set([
  ...parseAllowedOrigins(process.env.CLIENT_URL),
  ...parseAllowedOrigins(process.env.ADMIN_URL),
  'https://jannat-collection-customer.vercel.app',
  'https://jannat-collection.vercel.app',
  'https://jannat-collection-admin.vercel.app',
  ...(isProduction ? [] : devOrigins),
])];

// Requests with no Origin header (Paystack webhooks, health pings, server-to-server) are allowed.
const isAllowedOrigin = (origin) => !origin || uniqueAllowedOrigins.includes(origin);

const corsOptions = {
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) return callback(null, true);
    const error = new Error(`Origin ${origin} not allowed by CORS`);
    error.status = 403;
    return callback(error);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

/* ---------- Middleware ---------- */
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: isProduction ? undefined : false,
}));
app.use(cors(corsOptions));

// Keep the raw body ONLY for the Paystack webhook (signature check needs it).
app.use(express.json({
  limit: '10mb',
  verify: (req, res, buffer) => {
    if (req.originalUrl.startsWith('/api/paystack/webhook')) {
      req.rawBody = buffer;
    }
  },
}));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

const stripOperators = (value) => {
  if (Array.isArray(value)) return value.map(stripOperators);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !key.startsWith('$') && !key.includes('.'))
        .map(([key, val]) => [key, stripOperators(val)])
    );
  }
  return value;
};

app.use((req, res, next) => {
  if (!req.originalUrl.startsWith('/api/paystack/webhook') && req.body) req.body = stripOperators(req.body);
  next();
});

/* ---------- Rate limiting (one limiter per purpose) ---------- */
const makeLimiter = (limit, extra = {}) => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many requests, please try again later.' },
  ...extra,
});

const globalLimiter = makeLimiter(300, {
  skip: (req) => req.path === '/api/health' || req.originalUrl.startsWith('/api/paystack/webhook'),
});
const loginLimiter = makeLimiter(10, { skipSuccessfulRequests: true });
const registerLimiter = makeLimiter(10);
const newsletterLimiter = makeLimiter(10);
const complaintLimiter = makeLimiter(10);
const checkoutLimiter = makeLimiter(20);
const verifyLimiter = makeLimiter(30);
const uploadLimiter = makeLimiter(30);

app.use(globalLimiter);

/* ---------- Static files ---------- */
const staticOptions = {
  dotfiles: 'ignore',
  index: false,
  setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
};
app.use(express.static(path.join(__dirname, 'public'), staticOptions));

/* ---------- Health (always available, even when the DB is down) ---------- */
app.get('/api/health', (req, res) => {
  res.json({
    status: isDbAvailable() ? 'ok' : 'degraded',
    database: isDbAvailable() ? 'connected' : 'unavailable',
    timestamp: new Date().toISOString(),
  });
});

/* ---------- 503 gate while the database is not ready ---------- */
app.use('/api', (req, res, next) => {
  if (req.path === '/health') return next();
  if (!isDbAvailable()) {
    return res.status(503).json({ message: 'Server is starting up, please retry in a few seconds.' });
  }
  return next();
});

/* ---------- Route-specific limits (POST only, so admin GETs are not throttled) ---------- */
app.post('/api/auth/login', loginLimiter);
app.post('/api/auth/register', registerLimiter);
app.post('/api/newsletter', newsletterLimiter);
app.post('/api/newsletter/unsubscribe', newsletterLimiter);
app.get('/api/newsletter/unsubscribe', newsletterLimiter);
app.post('/api/complaints', complaintLimiter);
app.post('/api/paystack/initialize', checkoutLimiter);
app.get('/api/paystack/verify/:reference', verifyLimiter);
app.post('/api/upload', uploadLimiter);

/* ---------- Routes ---------- */
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/complaints', complaintRoutes);
app.use('/api/paystack', paystackRoutes);
app.use('/api/newsletter', newsletterRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/config', configRoutes);

/* ---------- Upload static files ---------- */
app.use('/uploads', express.static(path.join(__dirname, 'public', 'uploads'), staticOptions));

/* ---------- Error handling ---------- */
app.use('/api', (req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body too large' });
  }
  const status = error.status || 500;
  if (status >= 500) console.error('Unhandled error:', error);
  return res.status(status).json({ message: status >= 500 ? 'Internal server error' : error.message });
});

/* ---------- HTTP + Socket.IO ---------- */
const startServer = (port) => {
  const server = createServer(app);
  const io = new Server(server, {
    cors: {
      origin: (origin, callback) => {
        if (isAllowedOrigin(origin)) return callback(null, true);
        return callback(new Error(`Origin ${origin} not allowed by Socket.IO CORS`));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });
  app.set('io', io);

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('Authentication required'));
      const decoded = verifyToken(token);
      const user = await User.findById(decoded.id).select('role suspended');
      if (!user || user.suspended || user.role !== 'admin') return next(new Error('Admin authentication required'));
      socket.join('admins');
      return next();
    } catch {
      return next(new Error('Invalid authentication'));
    }
  });

  io.on('connection', (socket) => {
    console.log('Admin socket connected:', socket.id);
    socket.on('disconnect', () => {
      console.log('Admin socket disconnected:', socket.id);
    });
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`Backend running on port ${port}`);
  });
};

/* ---------- Background startup work (never blocks listening) ---------- */
const connectWithRetry = async (attempt = 1) => {
  try {
    await connectDB();
    if (!isDbAvailable()) throw new Error('connectDB finished but the database is not available');
    console.log('Database connected');
    await ensureDefaultAdmin();
  } catch (error) {
    const delayMs = Math.min(30000, 2000 * 2 ** (attempt - 1));
    console.error(`Database connection failed (attempt ${attempt}): ${error.message}. Retrying in ${delayMs / 1000}s`);
    setTimeout(() => connectWithRetry(attempt + 1), delayMs);
  }
};

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

const initializeApp = async () => {
  // Listen FIRST so Render sees an open port immediately; the 503 gate covers the DB warm-up window.
  startServer(Number(process.env.PORT) || 5001);

  connectWithRetry(); // background, with exponential backoff

  // SMTP check must never block startup (Render free plan blocks outbound SMTP).
  Promise.resolve(verifySmtpConnection()).catch((error) => {
    console.warn('SMTP verification failed:', error?.message || String(error));
  });
};

initializeApp().catch((error) => {
  console.error('Fatal startup error:', error);
  process.exit(1);
});
