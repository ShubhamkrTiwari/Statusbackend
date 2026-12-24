const AppConfig = require('../models/AppConfig');

const CONFIG_KEY = 'app_update';
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;
const VERSION_PATTERN = /^\d+(\.\d+){0,2}$/;

const DEFAULT_CONFIG = {
  key: CONFIG_KEY,
  isEnabled: false,
  forceUpdate: false,
  latestVersion: '1.0.0',
  latestBuildNumber: 1,
  title: 'Update Available',
  message: 'A new version of the app is available. Please update for the best experience.',
  androidUrl: '',
  iosUrl: ''
};

function parseVersionParts(version) {
  return String(version)
    .trim()
    .split('+')[0]
    .split('-')[0]
    .split('.')
    .map((part) => Number.parseInt(part, 10))
    .map((num) => (Number.isFinite(num) && num >= 0 ? num : 0));
}

function isVersionLower(currentVersion, latestVersion) {
  const current = parseVersionParts(currentVersion);
  const latest = parseVersionParts(latestVersion);
  const maxLen = Math.max(current.length, latest.length);
  for (let i = 0; i < maxLen; i += 1) {
    const a = current[i] || 0;
    const b = latest[i] || 0;
    if (a < b) return true;
    if (a > b) return false;
  }
  return false;
}

function formatConfig(doc) {
  return {
    isEnabled: Boolean(doc.isEnabled),
    forceUpdate: Boolean(doc.forceUpdate),
    latestVersion: doc.latestVersion || '1.0.0',
    latestBuildNumber: doc.latestBuildNumber || 1,
    title: doc.title || DEFAULT_CONFIG.title,
    message: doc.message || DEFAULT_CONFIG.message,
    androidUrl: doc.androidUrl || '',
    iosUrl: doc.iosUrl || '',
    updatedAt: doc.updatedAt
  };
}

async function getOrCreateConfig() {
  await AppConfig.updateOne(
    { key: CONFIG_KEY },
    { $setOnInsert: DEFAULT_CONFIG },
    { upsert: true }
  );
  return AppConfig.findOne({ key: CONFIG_KEY });
}

/**
 * Checks whether the caller's app version/build requires an update.
 */
async function getAppUpdateStatus(req, res, next) {
  try {
    const config = await getOrCreateConfig();
    const version = typeof req.query.version === 'string' ? req.query.version.trim() : '';
    const buildRaw = req.query.build !== undefined ? Number(req.query.build) : NaN;
    const platform = typeof req.query.platform === 'string' ? req.query.platform.trim().toLowerCase() : '';

    let updateRequired = false;
    if (config.isEnabled) {
      if (version) {
        updateRequired = isVersionLower(version, config.latestVersion);
      } else if (Number.isInteger(buildRaw) && buildRaw > 0) {
        updateRequired = buildRaw < (config.latestBuildNumber || 1);
      }
    }

    const storeUrl =
      platform === 'ios' ? config.iosUrl || config.androidUrl || '' : config.androidUrl || config.iosUrl || '';

    return res.status(200).json({
      ...formatConfig(config),
      updateRequired,
      storeUrl
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Returns the app update configuration for the admin app.
 */
async function getAppUpdateAdmin(req, res, next) {
  try {
    const config = await getOrCreateConfig();
    return res.status(200).json({
      config: formatConfig(config)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Updates app update prompt settings from the admin app.
 */
async function updateAppUpdate(req, res, next) {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ message: 'Request body must be a JSON object' });
    }

    const updates = {};
    for (const flag of ['isEnabled', 'forceUpdate']) {
      if (Object.prototype.hasOwnProperty.call(body, flag)) {
        if (typeof body[flag] !== 'boolean') {
          return res.status(400).json({ message: `${flag} must be a boolean` });
        }
        updates[flag] = body[flag];
      }
    }

    if (Object.prototype.hasOwnProperty.call(body, 'latestVersion')) {
      if (typeof body.latestVersion !== 'string' || !VERSION_PATTERN.test(body.latestVersion.trim())) {
        return res.status(400).json({ message: 'latestVersion must look like 1.0.0' });
      }
      updates.latestVersion = body.latestVersion.trim();
    }

    if (Object.prototype.hasOwnProperty.call(body, 'latestBuildNumber')) {
      const build = Number(body.latestBuildNumber);
      if (!Number.isInteger(build) || build < 1) {
        return res.status(400).json({ message: 'latestBuildNumber must be a positive integer' });
      }
      updates.latestBuildNumber = build;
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

    for (const urlField of ['androidUrl', 'iosUrl']) {
      if (Object.prototype.hasOwnProperty.call(body, urlField)) {
        if (typeof body[urlField] !== 'string') {
          return res.status(400).json({ message: `${urlField} must be a string` });
        }
        const trimmed = body[urlField].trim();
        if (trimmed && !HTTP_URL_PATTERN.test(trimmed)) {
          return res.status(400).json({ message: `${urlField} must be a valid http or https URL` });
        }
        updates[urlField] = trimmed;
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'Provide at least one field to update' });
    }

    const config = await getOrCreateConfig();
    Object.assign(config, updates);
    await config.save();

    return res.status(200).json({
      message: 'App update config saved',
      config: formatConfig(config)
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  isVersionLower,
  getAppUpdateStatus,
  getAppUpdateAdmin,
  updateAppUpdate
};
