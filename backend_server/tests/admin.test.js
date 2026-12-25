const test = require('node:test');
const assert = require('node:assert/strict');
const { scryptSync } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';

const Competition = require('../models/Competition');
const LoginLog = require('../models/LoginLog');
const Template = require('../models/Template');
const User = require('../models/User');
const { _resetLoginFailures } = require('../controllers/adminController');
const { UPLOAD_DIR } = require('../middleware/uploadMiddleware');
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

  const data = await response.json();
  return { status: response.status, data };
}

test('Admin app auth, dashboard stats, users, templates, and competitions suite', async (t) => {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const createdFiles = [];
  t.after(async () => {
    for (const filePath of createdFiles) {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  const original = {
    userCount: User.countDocuments,
    userFind: User.find,
    userFindById: User.findById,
    templateCount: Template.countDocuments,
    templateAggregate: Template.aggregate,
    templateFind: Template.find,
    templateFindById: Template.findById,
    templateCreate: Template.create,
    templateDeleteOne: Template.deleteOne,
    compCount: Competition.countDocuments,
    compFind: Competition.find,
    compFindById: Competition.findById,
    compCreate: Competition.create,
    compDeleteOne: Competition.deleteOne,
    loginLogCount: LoginLog.countDocuments,
    loginLogFind: LoginLog.find
  };

  let users;
  let templates;
  let competitions;
  let loginLogs;
  const adminEmail = 'admin@caratonetechnologies.com';
  const adminPassword = 'StrongAdminPassword!2026';
  const salt = 'testsalt12345678';
  const hashHex = scryptSync(adminPassword, salt, 64).toString('hex');

  t.beforeEach(() => {
    _resetLoginFailures();
    process.env.ADMIN_EMAIL = adminEmail;
    process.env.ADMIN_PASSWORD_HASH = `scrypt$${salt}$${hashHex}`;
    delete process.env.ADMIN_PASSWORD;

    users = [
      {
        _id: new mongoose.Types.ObjectId(),
        displayName: 'Alice',
        email: 'alice@example.com',
        isVerified: true,
        purpose: 'Personal',
        religion: 'Hindu',
        language: 'Hindi',
        isPremium: true,
        isBlocked: false,
        createdAt: new Date('2026-12-01T10:00:00Z'),
        updatedAt: new Date('2026-12-01T10:00:00Z'),
        async save() {
          this.updatedAt = new Date();
          return this;
        }
      },
      {
        _id: new mongoose.Types.ObjectId(),
        displayName: 'Bob',
        email: 'bob@example.com',
        isVerified: false,
        purpose: 'Business',
        religion: 'Hindu',
        language: 'English',
        isPremium: false,
        isBlocked: true,
        createdAt: new Date('2026-12-02T10:00:00Z'),
        updatedAt: new Date('2026-12-02T10:00:00Z'),
        async save() {
          this.updatedAt = new Date();
          return this;
        }
      }
    ];

    templates = [
      {
        _id: new mongoose.Types.ObjectId(),
        title: 'User Quote',
        quote: 'Hello world',
        author: 'Alice',
        category: 'Motivation',
        language: 'Hindi',
        imageUrl: '',
        fontFamily: 'Poppins',
        likesCount: 5,
        likedBy: [],
        createdBy: users[0]._id,
        createdAt: new Date('2026-12-10T10:00:00Z'),
        async save() {
          return this;
        }
      }
    ];

    competitions = [
      {
        _id: new mongoose.Types.ObjectId(),
        rank: 1,
        name: 'Diwali Reel',
        score: '1500',
        prize: '₹1000',
        videoUrl: 'https://example.com/v1.mp4',
        date: 'आज',
        createdAt: new Date('2026-12-15T10:00:00Z'),
        async save() {
          return this;
        }
      }
    ];

    const matchSimple = (doc, filter = {}) =>
      Object.entries(filter).every(([k, v]) => {
        if (k === '$or') {
          return v.some((cond) => matchSimple(doc, cond));
        }
        if (v instanceof RegExp) {
          return v.test(doc[k] || '');
        }
        return doc[k] === v;
      });

    const makeFindChain = (list, filter = {}) => {
      let result = list.filter((item) => matchSimple(item, filter));
      return {
        sort(spec = {}) {
          if (spec.rank === 1) {
            result = [...result].sort((a, b) => a.rank - b.rank || b.createdAt - a.createdAt);
          } else if (spec.createdAt === -1) {
            result = [...result].sort((a, b) => b.createdAt - a.createdAt);
          }
          return this;
        },
        skip(n) {
          result = result.slice(n);
          return this;
        },
        limit(n) {
          return Promise.resolve(result.slice(0, n));
        },
        then(resolve, reject) {
          return Promise.resolve(result).then(resolve, reject);
        }
      };
    };

    User.countDocuments = async (filter = {}) => users.filter((u) => matchSimple(u, filter)).length;
    User.find = (filter = {}) => makeFindChain(users, filter);
    User.findById = async (id) => users.find((u) => u._id.toString() === id.toString()) || null;

    Template.countDocuments = async (filter = {}) => templates.filter((item) => matchSimple(item, filter)).length;
    Template.aggregate = async () => [
      { _id: null, totalLikes: templates.reduce((sum, item) => sum + (item.likesCount || 0), 0) }
    ];
    Template.find = (filter = {}) => makeFindChain(templates, filter);
    Template.findById = async (id) => templates.find((item) => item._id.toString() === id.toString()) || null;
    Template.create = async (payload) => {
      const doc = {
        _id: new mongoose.Types.ObjectId(),
        ...payload,
        likesCount: 0,
        likedBy: [],
        createdAt: new Date(),
        async save() {
          return this;
        }
      };
      templates.push(doc);
      return doc;
    };
    Template.deleteOne = async (filter) => {
      const idx = templates.findIndex((item) => item._id.toString() === filter._id.toString());
      if (idx === -1) return { deletedCount: 0 };
      templates.splice(idx, 1);
      return { deletedCount: 1 };
    };

    Competition.countDocuments = async () => competitions.length;
    Competition.find = (filter = {}) => makeFindChain(competitions, filter);
    Competition.findById = async (id) => competitions.find((item) => item._id.toString() === id.toString()) || null;
    Competition.create = async (payload) => {
      const doc = {
        _id: new mongoose.Types.ObjectId(),
        ...payload,
        createdAt: new Date(),
        async save() {
          return this;
        }
      };
      competitions.push(doc);
      return doc;
    };
    Competition.deleteOne = async (filter) => {
      const idx = competitions.findIndex((item) => item._id.toString() === filter._id.toString());
      if (idx === -1) return { deletedCount: 0 };
      competitions.splice(idx, 1);
      return { deletedCount: 1 };
    };

    loginLogs = [
      {
        _id: new mongoose.Types.ObjectId(),
        userId: users[0]._id,
        email: users[0].email,
        displayName: users[0].displayName,
        isNewUser: false,
        ip: '127.0.0.1',
        userAgent: 'CraftUs/1.0',
        loggedInAt: new Date('2026-12-20T10:00:00Z')
      }
    ];
    LoginLog.countDocuments = async () => loginLogs.length;
    LoginLog.find = (filter = {}) => makeFindChain(loginLogs, filter);
  });

  t.after(() => {
    LoginLog.countDocuments = original.loginLogCount;
    LoginLog.find = original.loginLogFind;
    User.countDocuments = original.userCount;
    User.find = original.userFind;
    User.findById = original.userFindById;
    Template.countDocuments = original.templateCount;
    Template.aggregate = original.templateAggregate;
    Template.find = original.templateFind;
    Template.findById = original.templateFindById;
    Template.create = original.templateCreate;
    Template.deleteOne = original.templateDeleteOne;
    Competition.countDocuments = original.compCount;
    Competition.find = original.compFind;
    Competition.findById = original.compFindById;
    Competition.create = original.compCreate;
    Competition.deleteOne = original.compDeleteOne;
  });

  async function loginAsAdmin() {
    const res = await requestJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword }
    });
    assert.equal(res.status, 200);
    return res.data.token;
  }

  await t.test('POST /api/admin/login authenticates with scrypt hash and enforces rate limit', async () => {
    for (let i = 0; i < 5; i += 1) {
      const bad = await requestJson(baseUrl, '/api/admin/login', {
        method: 'POST',
        body: { email: adminEmail, password: 'wrong-password' }
      });
      assert.equal(bad.status, 401);
    }

    const locked = await requestJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword }
    });
    assert.equal(locked.status, 429);

    _resetLoginFailures();
    const ok = await requestJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { email: ' ADMIN@CaratoneTechnologies.com ', password: adminPassword }
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.admin.role, 'admin');

    const meRes = await requestJson(baseUrl, '/api/admin/me', { token: ok.data.token });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.admin.email, adminEmail);

    // Regular user JWT must be rejected on admin routes
    const userToken = jwt.sign({ email: 'alice@example.com' }, process.env.JWT_SECRET, {
      subject: users[0]._id.toString(),
      expiresIn: '1h'
    });
    const forbidden = await requestJson(baseUrl, '/api/admin/me', { token: userToken });
    assert.equal(forbidden.status, 401);
  });

  await t.test('GET /api/admin/stats returns dashboard overview counts', async () => {
    const token = await loginAsAdmin();
    const res = await requestJson(baseUrl, '/api/admin/stats', { token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.stats, {
      totalUsers: 2,
      verifiedUsers: 1,
      premiumUsers: 1,
      blockedUsers: 1,
      totalTemplates: 1,
      totalLikes: 5,
      totalCompetitions: 1,
      totalLogins: 1
    });
    assert.equal(res.data.recentUsers.length, 2);
    assert.equal(res.data.recentTemplates.length, 1);
    assert.equal(res.data.recentLogins.length, 1);

    const loginsRes = await requestJson(baseUrl, '/api/admin/logins', { token });
    assert.equal(loginsRes.status, 200);
    assert.equal(loginsRes.data.logins.length, 1);
    assert.equal(loginsRes.data.logins[0].email, 'alice@example.com');
  });

  await t.test('GET and PATCH /api/admin/users list, search, and toggle isPremium/isBlocked', async () => {
    const token = await loginAsAdmin();

    const searchRes = await requestJson(baseUrl, '/api/admin/users?search=bob', { token });
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.data.users.length, 1);
    assert.equal(searchRes.data.users[0].email, 'bob@example.com');

    const patchRes = await requestJson(baseUrl, `/api/admin/users/${users[1]._id}`, {
      method: 'PATCH',
      token,
      body: { isPremium: true, isBlocked: false }
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.user.isPremium, true);
    assert.equal(patchRes.data.user.isBlocked, false);
  });

  await t.test('Admin templates moderation supports official upload, edit, and delete of any template', async () => {
    const token = await loginAsAdmin();

    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const form = new FormData();
    form.append('title', 'Official Banner');
    form.append('category', 'Festival');
    form.append('image', new Blob([pngBytes], { type: 'image/png' }), 'official.png');

    const uploadRes = await fetch(`${baseUrl}/api/admin/templates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form
    });
    assert.equal(uploadRes.status, 201);
    const created = await uploadRes.json();
    assert.equal(created.template.author, 'CraftUs Official');
    const diskPath = path.join(UPLOAD_DIR, path.basename(created.template.imageUrl));
    createdFiles.push(diskPath);
    assert.equal(fs.existsSync(diskPath), true);

    const listRes = await requestJson(baseUrl, '/api/admin/templates?search=Official', { token });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.templates.length, 1);

    const patchRes = await requestJson(baseUrl, `/api/admin/templates/${created.template.id}`, {
      method: 'PATCH',
      token,
      body: { title: 'Updated Official Banner', category: 'Trending' }
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.template.title, 'Updated Official Banner');

    // Admin can delete a user-created template too
    const userTemplateId = templates[0]._id.toString();
    const delUserTemplate = await requestJson(baseUrl, `/api/admin/templates/${userTemplateId}`, {
      method: 'DELETE',
      token
    });
    assert.equal(delUserTemplate.status, 200);

    // Deleting the official uploaded template removes its image from disk
    const delOfficial = await requestJson(baseUrl, `/api/admin/templates/${created.template.id}`, {
      method: 'DELETE',
      token
    });
    assert.equal(delOfficial.status, 200);
    assert.equal(fs.existsSync(diskPath), false);
  });

  await t.test('Admin video upload appears in all users feed with mediaType=video', async () => {
    const token = await loginAsAdmin();
    const mp4Bytes = Buffer.from([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50]);
    const form = new FormData();
    form.append('title', 'Official Status Video');
    form.append('category', 'Trending');
    form.append('video', new Blob([mp4Bytes], { type: 'video/mp4' }), 'status.mp4');

    const uploadRes = await fetch(`${baseUrl}/api/admin/templates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form
    });
    assert.equal(uploadRes.status, 201);
    const created = await uploadRes.json();
    assert.equal(created.template.mediaType, 'video');
    assert.match(created.template.videoUrl, /^http:\/\/127\.0\.0\.1:\d+\/uploads\/templates\/.+\.mp4$/);

    const diskPath = path.join(UPLOAD_DIR, path.basename(created.template.videoUrl));
    createdFiles.push(diskPath);
    assert.equal(fs.existsSync(diskPath), true);

    const feedRes = await requestJson(baseUrl, '/api/templates?mediaType=video');
    assert.equal(feedRes.status, 200);
    assert.equal(feedRes.data.templates.length, 1);
    assert.equal(feedRes.data.templates[0].id, created.template.id);
    assert.equal(feedRes.data.templates[0].mediaType, 'video');

    const delRes = await requestJson(baseUrl, `/api/admin/templates/${created.template.id}`, {
      method: 'DELETE',
      token
    });
    assert.equal(delRes.status, 200);
    assert.equal(fs.existsSync(diskPath), false);
  });

  await t.test('Competitions CRUD works for admin and public GET /api/competitions stays open', async () => {
    const token = await loginAsAdmin();

    const publicGet = await requestJson(baseUrl, '/api/competitions');
    assert.equal(publicGet.status, 200);
    assert.equal(publicGet.data.competitions.length, 1);

    const createRes = await requestJson(baseUrl, '/api/admin/competitions', {
      method: 'POST',
      token,
      body: {
        rank: 2,
        name: 'New Year Contest',
        score: '2500',
        prize: '₹2000',
        videoUrl: 'https://example.com/contest.mp4',
        date: 'आज'
      }
    });
    assert.equal(createRes.status, 201);
    const compId = createRes.data.competition.id;

    const patchRes = await requestJson(baseUrl, `/api/admin/competitions/${compId}`, {
      method: 'PATCH',
      token,
      body: { rank: 1, prize: '₹3000' }
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.competition.prize, '₹3000');

    const delRes = await requestJson(baseUrl, `/api/admin/competitions/${compId}`, {
      method: 'DELETE',
      token
    });
    assert.equal(delRes.status, 200);
  });
});
