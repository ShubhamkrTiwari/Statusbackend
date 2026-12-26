const AppConfig = require('../models/AppConfig');

const CONFIG_KEY = 'maintenance';
const CACHE_TTL_MS = 5 * 1000;

const DEFAULT_MAINTENANCE = {
  key: CONFIG_KEY,
  isEnabled: false,
  title: 'Under Maintenance',
  message: 'App is currently under maintenance for server updates. Please try again shortly.'
};

let cachedState = null;
let cacheExpiresAt = 0;

function formatMaintenance(doc) {
  return {
    isEnabled: Boolean(doc.isEnabled),
    title: doc.title || DEFAULT_MAINTENANCE.title,
    message: doc.message || DEFAULT_MAINTENANCE.message,
    updatedAt: doc.updatedAt || null
  };
}

async function getOrCreateMaintenance() {
  await AppConfig.updateOne(
    { key: CONFIG_KEY },
    { $setOnInsert: DEFAULT_MAINTENANCE },
    { upsert: true }
  );
  return AppConfig.findOne({ key: CONFIG_KEY });
}

async function loadMaintenanceCached() {
  if (cachedState && Date.now() < cacheExpiresAt) {
    return cachedState;
  }
  const doc = await getOrCreateMaintenance();
  cachedState = formatMaintenance(doc);
  cacheExpiresAt = Date.now() + CACHE_TTL_MS;
  return cachedState;
}

/**
 * Public endpoint so the user app can check maintenance mode on open/resume.
 */
async function getMaintenanceStatus(req, res, next) {
  try {
    const state = await loadMaintenanceCached();
    return res.status(200).json(state);
  } catch (error) {
    return next(error);
  }
}

/**
 * Admin endpoint to read current maintenance mode configuration.
 */
async function getMaintenanceAdmin(req, res, next) {
  try {
    const doc = await getOrCreateMaintenance();
    const state = formatMaintenance(doc);
    cachedState = state;
    cacheExpiresAt = Date.now() + CACHE_TTL_MS;
    return res.status(200).json({ config: state });
  } catch (error) {
    return next(error);
  }
}

/**
 * Admin endpoint to toggle maintenance mode ON/OFF and customize title/message.
 */
async function updateMaintenance(req, res, next) {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ message: 'Request body must be a JSON object' });
    }

    const updates = {};
    if (Object.prototype.hasOwnProperty.call(body, 'isEnabled')) {
      if (typeof body.isEnabled !== 'boolean') {
        return res.status(400).json({ message: 'isEnabled must be a boolean' });
      }
      updates.isEnabled = body.isEnabled;
    }

    for (const [field, maxLen] of [
      ['title', 100],
      ['message', 500]
    ]) {
      if (Object.prototype.hasOwnProperty.call(body, field)) {
        if (typeof body[field] !== 'string' || !body[field].trim() || body[field].trim().length > maxLen) {
          return res.status(400).json({ message: `${field} must be between 1 and ${maxLen} characters` });
        }
        updates[field] = body[field].trim();
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'Provide at least one field to update' });
    }

    const doc = await getOrCreateMaintenance();
    Object.assign(doc, updates);
    await doc.save();

    const state = formatMaintenance(doc);
    cachedState = state;
    cacheExpiresAt = Date.now() + CACHE_TTL_MS;

    return res.status(200).json({
      message: state.isEnabled ? 'Maintenance mode enabled' : 'Maintenance mode disabled',
      config: state
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Blocks user app API requests with HTTP 503 when maintenance mode is enabled.
 */
async function maintenanceGuard(req, res, next) {
  if (process.env.NODE_ENV === 'test') {
    return next();
  }
  try {
    const state = await loadMaintenanceCached();
    if (state.isEnabled) {
      return res.status(503).json({
        maintenance: true,
        title: state.title,
        message: state.message
      });
    }
    return next();
  } catch (error) {
    return next();
  }
}

module.exports = {
  getMaintenanceStatus,
  getMaintenanceAdmin,
  updateMaintenance,
  maintenanceGuard
};
