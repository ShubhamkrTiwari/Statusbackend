const test = require('node:test');
const assert = require('node:assert/strict');
const { scryptSync } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';

const Notification = require('../models/Notification');
const User = require('../models/User');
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

test('Push notifications API suite', async (t) => {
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
    userFindByIdAndUpdate: User.findByIdAndUpdate,
    userFind: User.find,
    userUpdateMany: User.updateMany,
    notifFind: Notification.find,
    notifCreate: Notification.create
  };

  let users;
  let notifications;
  const adminEmail = 'admin@caratonetechnologies.com';
  const adminPassword = 'StrongAdminPassword!2026';
  const salt = 'testsalt12345678';

  t.beforeEach(() => {
    _resetLoginFailures();
    process.env.ADMIN_EMAIL = adminEmail;
    process.env.ADMIN_PASSWORD_HASH = `scrypt$${salt}$${scryptSync(adminPassword, salt, 64).toString('hex')}`;
    delete process.env.ADMIN_PASSWORD;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;

    users = [
      {
        _id: new mongoose.Types.ObjectId(),
        email: 'alice@example.com',
        isPremium: true,
        isBlocked: false,
        fcmTokens: []
      }
    ];
    notifications = [];

    User.findByIdAndUpdate = async (id, update) => {
      const user = users.find((u) => u._id.toString() === id.toString());
      if (!user) return null;
      if (update.$addToSet && update.$addToSet.fcmTokens) {
        if (!user.fcmTokens.includes(update.$addToSet.fcmTokens)) {
          user.fcmTokens.push(update.$addToSet.fcmTokens);
        }
      }
      if (update.$pull && update.$pull.fcmTokens) {
        user.fcmTokens = user.fcmTokens.filter((tk) => tk !== update.$pull.fcmTokens);
      }
      return user;
    };

    User.find = async (filter = {}) =>
      users.filter((u) => {
        if (filter.isPremium === true && !u.isPremium) return false;
        if (filter._id && u._id.toString() !== filter._id.toString()) return false;
        if (filter.fcmTokens && filter.fcmTokens.$ne) {
          return u.fcmTokens.length > 0;
        }
        return true;
      });

    User.updateMany = async () => ({ modifiedCount: 0 });

    Notification.find = () => ({
      sort() {
        return this;
      },
      limit(n) {
        return Promise.resolve([...notifications].reverse().slice(0, n));
      }
    });

    Notification.create = async (payload) => {
      const doc = {
        _id: new mongoose.Types.ObjectId(),
        ...payload,
        createdAt: new Date()
      };
      notifications.push(doc);
      return doc;
    };
  });

  t.after(() => {
    User.findByIdAndUpdate = original.userFindByIdAndUpdate;
    User.find = original.userFind;
    User.updateMany = original.userUpdateMany;
    Notification.find = original.notifFind;
    Notification.create = original.notifCreate;
  });

  async function loginAsAdmin() {
    const res = await requestJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword }
    });
    assert.equal(res.status, 200);
    return res.data.token;
  }

  await t.test('User registers and removes FCM device token', async () => {
    const userToken = jwt.sign({ email: users[0].email }, process.env.JWT_SECRET, {
      subject: users[0]._id.toString(),
      expiresIn: '1h'
    });

    assert.equal(
      (await requestJson(baseUrl, '/api/notifications/register-token', { method: 'POST', body: { token: 'sample-fcm-token-12345' } })).status,
      401
    );

    const regRes = await requestJson(baseUrl, '/api/notifications/register-token', {
      method: 'POST',
      token: userToken,
      body: { token: 'sample-fcm-token-12345' }
    });
    assert.equal(regRes.status, 200);
    assert.deepEqual(users[0].fcmTokens, ['sample-fcm-token-12345']);

    const delRes = await requestJson(baseUrl, '/api/notifications/register-token', {
      method: 'DELETE',
      token: userToken,
      body: { token: 'sample-fcm-token-12345' }
    });
    assert.equal(delRes.status, 200);
    assert.deepEqual(users[0].fcmTokens, []);
  });

  await t.test('Admin sends notification and lists history cleanly even before FCM creds are set', async () => {
    const adminToken = await loginAsAdmin();
    users[0].fcmTokens = ['device-token-abc-12345'];

    assert.equal((await requestJson(baseUrl, '/api/admin/notifications')).status, 401);

    const sendRes = await requestJson(baseUrl, '/api/admin/notifications/send', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'New Year 2027 Templates!',
        body: 'Check out our latest festive templates now.',
        target: 'all'
      }
    });
    assert.equal(sendRes.status, 201);
    assert.equal(sendRes.data.pushConfigured, false);
    assert.equal(sendRes.data.totalTokens, 1);
    assert.equal(sendRes.data.notification.status, 'saved_no_fcm');

    const listRes = await requestJson(baseUrl, '/api/admin/notifications', { token: adminToken });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.pushConfigured, false);
    assert.equal(listRes.data.registeredDevicesCount, 1);
    assert.equal(listRes.data.notifications.length, 1);
  });
});
