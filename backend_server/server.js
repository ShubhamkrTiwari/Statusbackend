require('dotenv').config({ path: `${__dirname}/.env` });

const path = require('path');
const cors = require('cors');
const express = require('express');
const multer = require('multer');
const connectDB = require('./config/db');
const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const templateRoutes = require('./routes/templateRoutes');
const competitionRoutes = require('./routes/competitionRoutes');
const subscriptionRoutes = require('./routes/subscriptionRoutes');
const appUpdateRoutes = require('./routes/appUpdateRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const { getMaintenanceStatus, maintenanceGuard } = require('./controllers/maintenanceController');

const app = express();
const port = Number(process.env.PORT) || 3000;
const corsOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.set('trust proxy', 1);
app.use(cors(corsOrigins.length > 0 ? { origin: corsOrigins } : undefined));
app.use(express.json({ limit: '10kb' }));

if (process.env.NODE_ENV !== 'test') {
  app.use((req, res, next) => {
    res.on('finish', () => {
      console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode}`);
    });
    next();
  });
}

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.get('/api/maintenance', getMaintenanceStatus);
app.use('/api/admin', adminRoutes);
app.use('/api/auth', maintenanceGuard, authRoutes);
app.use('/api/templates', maintenanceGuard, templateRoutes);
app.use('/api/competitions', maintenanceGuard, competitionRoutes);
app.use('/api/subscriptions', maintenanceGuard, subscriptionRoutes);
app.use('/api/app-update', maintenanceGuard, appUpdateRoutes);
app.use('/api/notifications', maintenanceGuard, notificationRoutes);

app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) {
    return next(error);
  }

  if (error instanceof multer.MulterError) {
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message =
      error.code === 'LIMIT_FILE_SIZE' ? 'Uploaded media must be 50MB or smaller' : error.message;
    return res.status(status).json({ message });
  }
  if (error.status === 400) {
    return res.status(400).json({ message: error.message });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body is too large' });
  }
  if (error instanceof SyntaxError && error.status === 400) {
    return res.status(400).json({ message: 'Request body must be valid JSON' });
  }
  if (error.code === 11000) {
    return res.status(409).json({ message: 'An account with this email already exists' });
  }

  return res.status(500).json({ message: 'Internal server error' });
});

async function startServer() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters');
  }

  await connectDB();
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on port ${port} (0.0.0.0)`);
  });
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('Failed to start server:', error);
    process.exitCode = 1;
  });
}

module.exports = { app, startServer };
