const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';

const mailerPath = require.resolve('../services/mailerService');
let sentEmails = [];
let sendOtpEmailImpl = async (email, otp) => {
  sentEmails.push({ email, otp });
};
require.cache[mailerPath] = {
  id: mailerPath,
  filename: mailerPath,
  loaded: true,
  exports: {
    sendOtpEmail: (email, otp) => sendOtpEmailImpl(email, otp)
  }
};

const Otp = require('../models/Otp');
const User = require('../models/User');
const { app } = require('../server');

function hashOtp(otp) {
  return createHash('sha256').update(otp).digest('hex');
}

function makeUserDoc(overrides = {}) {
  const doc = {
    _id: new mongoose.Types.ObjectId(),
    displayName: 'alice',
    email: 'alice@example.com',
    isVerified: true,
    purpose: 'Personal',
    religion: 'Hindu',
    language: 'Hindi',
    isPremium: true,
    saveCalls: 0,
    async save() {
      this.saveCalls += 1;
      return this;
    },
    ...overrides
  };
  return doc;
}

async function requestJson(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const data = await response.json();
  return { status: response.status, data };
}

test('Authentication and route protection suite', async (t) => {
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
    otpFindOne: Otp.findOne,
    otpDeleteMany: Otp.deleteMany,
    otpCreate: Otp.create,
    userFindOne: User.findOne,
    userFindById: User.findById,
    userCreate: User.create
  };

  t.beforeEach(() => {
    process.env.NODE_ENV = 'test';
    delete process.env.DEV_RETURN_OTP;
    sentEmails = [];
    sendOtpEmailImpl = async (email, otp) => {
      sentEmails.push({ email, otp });
    };
    Otp.findOne = original.otpFindOne;
    Otp.deleteMany = original.otpDeleteMany;
    Otp.create = original.otpCreate;
    User.findOne = original.userFindOne;
    User.findById = original.userFindById;
    User.create = original.userCreate;
  });

  await t.test('GET /health returns ok and unknown routes return JSON 404', async () => {
    const res = await requestJson(baseUrl, '/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { status: 'ok' });

    const notFound = await requestJson(baseUrl, '/api/unknown-route');
    assert.equal(notFound.status, 404);
    assert.deepEqual(notFound.data, { message: 'Route not found' });
  });

  await t.test('POST /api/auth/send-otp validates email', async () => {
    const res = await requestJson(baseUrl, '/api/auth/send-otp', {
      method: 'POST',
      body: { email: 'not-an-email' }
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.message, 'A valid email is required');
  });

  await t.test('POST /api/auth/send-otp enforces 30s resend cooldown', async () => {
    Otp.findOne = async () => ({ createdAt: new Date(Date.now() - 15 * 1000) });

    const res = await requestJson(baseUrl, '/api/auth/send-otp', {
      method: 'POST',
      body: { email: 'user@example.com' }
    });
    assert.equal(res.status, 429);
  });

  await t.test('POST /api/auth/send-otp stores hashed OTP, sends email, and hides OTP by default', async () => {
    let deletedFilter = null;
    let createdDoc = null;

    Otp.findOne = async () => ({ createdAt: new Date(Date.now() - 31 * 1000) });
    Otp.deleteMany = async (filter) => {
      deletedFilter = filter;
    };
    Otp.create = async (doc) => {
      createdDoc = doc;
      return doc;
    };

    const res = await requestJson(baseUrl, '/api/auth/send-otp', {
      method: 'POST',
      body: { email: '  User@Example.com ' }
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.message, 'OTP sent to your email');
    assert.equal(res.data.devOtp, undefined);
    assert.deepEqual(deletedFilter, { email: 'user@example.com' });
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].email, 'user@example.com');
    assert.match(sentEmails[0].otp, /^\d{6}$/);
    assert.equal(createdDoc.otp, hashOtp(sentEmails[0].otp));
    assert.notEqual(createdDoc.otp, sentEmails[0].otp);
  });

  await t.test('POST /api/auth/send-otp includes devOtp only when NODE_ENV=development and DEV_RETURN_OTP=true', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevDevOtp = process.env.DEV_RETURN_OTP;
    process.env.NODE_ENV = 'development';
    process.env.DEV_RETURN_OTP = 'true';

    try {
      Otp.findOne = async () => null;
      Otp.deleteMany = async () => {};
      Otp.create = async (doc) => doc;

      const res = await requestJson(baseUrl, '/api/auth/send-otp', {
        method: 'POST',
        body: { email: 'dev@example.com' }
      });

      assert.equal(res.status, 200);
      assert.equal(res.data.devOtp, sentEmails[0].otp);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevDevOtp === undefined) {
        delete process.env.DEV_RETURN_OTP;
      } else {
        process.env.DEV_RETURN_OTP = prevDevOtp;
      }
    }
  });

  await t.test('POST /api/auth/send-otp cleans up OTP record if email delivery fails', async () => {
    let deleteCount = 0;
    Otp.findOne = async () => null;
    Otp.deleteMany = async () => {
      deleteCount += 1;
    };
    Otp.create = async (doc) => doc;
    sendOtpEmailImpl = async () => {
      throw new Error('SMTP auth failed');
    };

    const res = await requestJson(baseUrl, '/api/auth/send-otp', {
      method: 'POST',
      body: { email: 'fail@example.com' }
    });
    assert.equal(res.status, 500);
    assert.equal(deleteCount, 2);
  });

  await t.test('POST /api/auth/send-otp falls back to devOtp on SMTP failure only in development', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevDevOtp = process.env.DEV_RETURN_OTP;

    try {
      Otp.findOne = async () => null;
      Otp.deleteMany = async () => {};
      Otp.create = async (doc) => doc;
      sendOtpEmailImpl = async () => {
        throw new Error('SMTP auth failed');
      };

      process.env.NODE_ENV = 'development';
      process.env.DEV_RETURN_OTP = 'true';
      const devRes = await requestJson(baseUrl, '/api/auth/send-otp', {
        method: 'POST',
        body: { email: 'devfallback@example.com' }
      });
      assert.equal(devRes.status, 200);
      assert.equal(devRes.data.message, 'OTP generated (dev fallback)');
      assert.match(devRes.data.devOtp, /^\d{6}$/);

      process.env.NODE_ENV = 'production';
      const prodRes = await requestJson(baseUrl, '/api/auth/send-otp', {
        method: 'POST',
        body: { email: 'prodfail@example.com' }
      });
      assert.equal(prodRes.status, 500);
      assert.equal(prodRes.data.devOtp, undefined);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevDevOtp === undefined) {
        delete process.env.DEV_RETURN_OTP;
      } else {
        process.env.DEV_RETURN_OTP = prevDevOtp;
      }
    }
  });

  await t.test('POST /api/auth/verify-otp rejects wrong OTP and increments attempts', async () => {
    let saved = false;
    const record = {
      email: 'alice@example.com',
      otp: hashOtp('123456'),
      attempts: 0,
      async save() {
        saved = true;
      }
    };
    Otp.findOne = async () => record;

    const res = await requestJson(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: { email: 'alice@example.com', otp: '000000' }
    });

    assert.equal(res.status, 400);
    assert.equal(record.attempts, 1);
    assert.equal(saved, true);
  });

  await t.test('POST /api/auth/verify-otp locks out after 5 attempts', async () => {
    Otp.findOne = async () => ({
      email: 'alice@example.com',
      otp: hashOtp('123456'),
      attempts: 5
    });

    const res = await requestJson(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: { email: 'alice@example.com', otp: '123456' }
    });

    assert.equal(res.status, 429);
  });

  await t.test('POST /api/auth/verify-otp creates new user and returns JWT', async () => {
    let otpsCleared = false;
    const newUser = makeUserDoc({ email: 'newuser@example.com', displayName: 'newuser' });

    Otp.findOne = async () => ({
      email: 'newuser@example.com',
      otp: hashOtp('654321'),
      attempts: 0
    });
    Otp.deleteMany = async () => {
      otpsCleared = true;
    };
    User.findOne = async () => null;
    User.create = async () => newUser;

    const res = await requestJson(baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: { email: 'newuser@example.com', otp: '654321' }
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.isNewUser, true);
    assert.equal(res.data.user.email, 'newuser@example.com');
    assert.equal(otpsCleared, true);

    const decoded = jwt.verify(res.data.token, process.env.JWT_SECRET);
    assert.equal(decoded.sub, newUser._id.toString());
    assert.equal(decoded.email, 'newuser@example.com');
  });

  await t.test('GET /api/auth/me enforces authentication and returns user profile', async () => {
    const missing = await requestJson(baseUrl, '/api/auth/me');
    assert.equal(missing.status, 401);

    const badFormat = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer abc extra' }
    });
    assert.equal(badFormat.status, 401);

    const invalidToken = await requestJson(baseUrl, '/api/auth/me', {
      token: 'not-a-jwt'
    });
    assert.equal(invalidToken.status, 401);

    const badSubToken = jwt.sign({ email: 'a@b.com' }, process.env.JWT_SECRET, {
      subject: 'not-an-object-id',
      expiresIn: '1h'
    });
    const badSubRes = await requestJson(baseUrl, '/api/auth/me', { token: badSubToken });
    assert.equal(badSubRes.status, 401);

    const user = makeUserDoc();
    const validToken = jwt.sign({ email: user.email }, process.env.JWT_SECRET, {
      subject: user._id.toString(),
      expiresIn: '1h'
    });

    User.findById = async () => null;
    const notFound = await requestJson(baseUrl, '/api/auth/me', { token: validToken });
    assert.equal(notFound.status, 404);

    User.findById = async (id) => (id === user._id.toString() ? user : null);
    const ok = await requestJson(baseUrl, '/api/auth/me', { token: validToken });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.email, user.email);
    assert.equal(ok.data.user.displayName, user.displayName);
  });

  await t.test('PATCH /api/auth/me validates fields and updates allowed profile attributes', async () => {
    const user = makeUserDoc();
    const token = jwt.sign({ email: user.email }, process.env.JWT_SECRET, {
      subject: user._id.toString(),
      expiresIn: '1h'
    });
    User.findById = async (id) => (id === user._id.toString() ? user : null);

    const unauth = await requestJson(baseUrl, '/api/auth/me', {
      method: 'PATCH',
      body: { displayName: 'Bob' }
    });
    assert.equal(unauth.status, 401);

    const disallowedOnly = await requestJson(baseUrl, '/api/auth/me', {
      method: 'PATCH',
      token,
      body: { isPremium: false, email: 'hacked@example.com' }
    });
    assert.equal(disallowedOnly.status, 400);

    const emptyName = await requestJson(baseUrl, '/api/auth/me', {
      method: 'PATCH',
      token,
      body: { displayName: '   ' }
    });
    assert.equal(emptyName.status, 400);

    const updated = await requestJson(baseUrl, '/api/auth/me', {
      method: 'PATCH',
      token,
      body: {
        displayName: '  Alice Sharma ',
        purpose: 'Business',
        language: 'English',
        isPremium: false
      }
    });

    assert.equal(updated.status, 200);
    assert.equal(updated.data.message, 'Profile updated');
    assert.equal(updated.data.user.displayName, 'Alice Sharma');
    assert.equal(updated.data.user.purpose, 'Business');
    assert.equal(updated.data.user.language, 'English');
    assert.equal(updated.data.user.isPremium, true);
    assert.equal(user.saveCalls, 1);
  });

  await t.test('Template and competition write routes require auth while GET routes stay open', async () => {
    const token = jwt.sign({ email: 'alice@example.com' }, process.env.JWT_SECRET, {
      subject: new mongoose.Types.ObjectId().toString(),
      expiresIn: '1h'
    });

    assert.equal((await requestJson(baseUrl, '/api/templates')).status, 501);
    assert.equal((await requestJson(baseUrl, '/api/templates', { method: 'POST' })).status, 401);
    assert.equal((await requestJson(baseUrl, '/api/templates', { method: 'POST', token })).status, 501);
    assert.equal((await requestJson(baseUrl, '/api/templates/like', { method: 'POST' })).status, 401);
    assert.equal((await requestJson(baseUrl, '/api/templates/like', { method: 'POST', token })).status, 501);

    assert.equal((await requestJson(baseUrl, '/api/competitions')).status, 501);
    assert.equal((await requestJson(baseUrl, '/api/competitions', { method: 'POST' })).status, 401);
    assert.equal((await requestJson(baseUrl, '/api/competitions', { method: 'POST', token })).status, 501);
  });
});
