const test = require('node:test');
const assert = require('node:assert/strict');
const { scryptSync } = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';

const AppConfig = require('../models/AppConfig');
const { isVersionLower } = require('../controllers/appConfigController');
const { _resetLoginFailures } = require('../controllers/adminController');
const { app } = require('../server');

async function requestJson(baseUrl, urlPath, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  return { status: response.status, data: await response.json() };
}

test('App update config API suite', async (t) => {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  const original = {
    updateOne: AppConfig.updateOne,
    findOne: AppConfig.findOne
  };

  let configDoc;
  const adminEmail = 'admin@caratonetechnologies.com';
  const adminPassword = 'StrongAdminPassword!2026';
  const salt = 'testsalt12345678';

  t.beforeEach(() => {
    _resetLoginFailures();
    process.env.ADMIN_EMAIL = adminEmail;
    process.env.ADMIN_PASSWORD_HASH = `scrypt$${salt}$${scryptSync(adminPassword, salt, 64).toString('hex')}`;
    delete process.env.ADMIN_PASSWORD;
    configDoc = null;

    AppConfig.updateOne = async (filter, update) => {
      if (!configDoc && update.$setOnInsert) {
        configDoc = {
          _id: new mongoose.Types.ObjectId(),
          ...update.$setOnInsert,
          updatedAt: new Date(),
          async save() {
            this.updatedAt = new Date();
            return this;
          }
        };
      }
    };
    AppConfig.findOne = async () => configDoc;
  });

  t.after(() => {
    AppConfig.updateOne = original.updateOne;
    AppConfig.findOne = original.findOne;
  });

  async function loginAsAdmin() {
    const res = await requestJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword }
    });
    assert.equal(res.status, 200);
    return res.data.token;
  }

  await t.test('Compares semantic versions accurately', () => {
    assert.equal(isVersionLower('1.0.9', '1.0.10'), true);
    assert.equal(isVersionLower('1.0.0', '1.1.0'), true);
    assert.equal(isVersionLower('1.2.0', '1.2.0'), false);
    assert.equal(isVersionLower('2.0.0', '1.9.9'), false);
    assert.equal(isVersionLower('1.0.0+5', '1.0.1'), true);
  });

  await t.test('Admin toggle and latestVersion control updateRequired in public API', async () => {
    const initial = await requestJson(baseUrl, '/api/app-update?version=1.0.0&platform=android');
    assert.equal(initial.status, 200);
    assert.equal(initial.data.isEnabled, false);
    assert.equal(initial.data.updateRequired, false);

    // Admin route requires token
    assert.equal((await requestJson(baseUrl, '/api/admin/app-update')).status, 401);

    const token = await loginAsAdmin();
    const enableRes = await requestJson(baseUrl, '/api/admin/app-update', {
      method: 'PATCH',
      token,
      body: {
        isEnabled: true,
        forceUpdate: true,
        latestVersion: '1.2.0',
        latestBuildNumber: 12,
        androidUrl: 'https://play.google.com/store/apps/details?id=com.craftus.app',
        iosUrl: 'https://apps.apple.com/app/id123456789'
      }
    });
    assert.equal(enableRes.status, 200);
    assert.equal(enableRes.data.config.isEnabled, true);
    assert.equal(enableRes.data.config.latestVersion, '1.2.0');

    // Older version sees updateRequired: true with platform storeUrl
    const oldUser = await requestJson(baseUrl, '/api/app-update?version=1.1.5&platform=android');
    assert.equal(oldUser.status, 200);
    assert.equal(oldUser.data.updateRequired, true);
    assert.equal(oldUser.data.forceUpdate, true);
    assert.equal(oldUser.data.storeUrl, 'https://play.google.com/store/apps/details?id=com.craftus.app');

    // Same or newer version sees updateRequired: false
    const latestUser = await requestJson(baseUrl, '/api/app-update?version=1.2.0&platform=ios');
    assert.equal(latestUser.status, 200);
    assert.equal(latestUser.data.updateRequired, false);
    assert.equal(latestUser.data.storeUrl, 'https://apps.apple.com/app/id123456789');

    // Build fallback works when version is omitted
    const oldBuild = await requestJson(baseUrl, '/api/app-update?build=10');
    assert.equal(oldBuild.data.updateRequired, true);

    // Turning isEnabled off stops prompting old users
    const disableRes = await requestJson(baseUrl, '/api/admin/app-update', {
      method: 'PATCH',
      token,
      body: { isEnabled: false }
    });
    assert.equal(disableRes.status, 200);
    const afterOff = await requestJson(baseUrl, '/api/app-update?version=1.0.0');
    assert.equal(afterOff.data.updateRequired, false);
  });
});
