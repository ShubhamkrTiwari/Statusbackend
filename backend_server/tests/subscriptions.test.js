const test = require('node:test');
const assert = require('node:assert/strict');
const { scryptSync } = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';

const SubscriptionPlan = require('../models/SubscriptionPlan');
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

test('Subscription plans API suite', async (t) => {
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
    updateOne: SubscriptionPlan.updateOne,
    find: SubscriptionPlan.find,
    findOne: SubscriptionPlan.findOne
  };

  let plans;
  const adminEmail = 'admin@caratonetechnologies.com';
  const adminPassword = 'StrongAdminPassword!2026';
  const salt = 'testsalt12345678';

  t.beforeEach(() => {
    _resetLoginFailures();
    process.env.ADMIN_EMAIL = adminEmail;
    process.env.ADMIN_PASSWORD_HASH = `scrypt$${salt}$${scryptSync(adminPassword, salt, 64).toString('hex')}`;
    delete process.env.ADMIN_PASSWORD;

    plans = [];

    SubscriptionPlan.updateOne = async (filter, update) => {
      const existing = plans.find((p) => p.code === filter.code);
      if (!existing && update.$setOnInsert) {
        plans.push({
          _id: new mongoose.Types.ObjectId(),
          ...update.$setOnInsert,
          updatedAt: new Date(),
          async save() {
            this.updatedAt = new Date();
            return this;
          }
        });
      }
    };

    SubscriptionPlan.find = (filter = {}) => {
      let result = plans.filter((p) =>
        Object.entries(filter).every(([k, v]) => p[k] === v)
      );
      return {
        sort(spec = {}) {
          if (spec.sortOrder === 1) {
            result = [...result].sort((a, b) => a.sortOrder - b.sortOrder);
          }
          return Promise.resolve(result);
        }
      };
    };

    SubscriptionPlan.findOne = async (filter = {}) =>
      plans.find((p) => {
        if (filter._id) return p._id.toString() === filter._id.toString();
        if (filter.code) return p.code === filter.code;
        return false;
      }) || null;
  });

  t.after(() => {
    SubscriptionPlan.updateOne = original.updateOne;
    SubscriptionPlan.find = original.find;
    SubscriptionPlan.findOne = original.findOne;
  });

  async function loginAsAdmin() {
    const res = await requestJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword }
    });
    assert.equal(res.status, 200);
    return res.data.token;
  }

  await t.test('Seeds default Monthly (99) and Weekly (49) plans and exposes active ones publicly', async () => {
    const res = await requestJson(baseUrl, '/api/subscriptions');
    assert.equal(res.status, 200);
    assert.equal(res.data.subscriptionsEnabled, true);
    assert.equal(res.data.plans.length, 2);
    assert.equal(res.data.plans[0].code, 'monthly');
    assert.equal(res.data.plans[0].price, 99);
    assert.equal(res.data.plans[1].code, 'weekly');
    assert.equal(res.data.plans[1].price, 49);
  });

  await t.test('Admin can turn plans off/on and changes reflect immediately in user app API', async () => {
    const adminToken = await loginAsAdmin();

    // Unauthenticated admin access blocked
    assert.equal((await requestJson(baseUrl, '/api/admin/subscriptions')).status, 401);

    // Turn off weekly plan
    const offWeekly = await requestJson(baseUrl, '/api/admin/subscriptions/weekly', {
      method: 'PATCH',
      token: adminToken,
      body: { isActive: false }
    });
    assert.equal(offWeekly.status, 200);
    assert.equal(offWeekly.data.plan.isActive, false);

    // User app sees only monthly
    const afterWeeklyOff = await requestJson(baseUrl, '/api/subscriptions');
    assert.equal(afterWeeklyOff.status, 200);
    assert.equal(afterWeeklyOff.data.subscriptionsEnabled, true);
    assert.equal(afterWeeklyOff.data.plans.length, 1);
    assert.equal(afterWeeklyOff.data.plans[0].code, 'monthly');

    // Turn off monthly too
    const offMonthly = await requestJson(baseUrl, '/api/admin/subscriptions/monthly', {
      method: 'PATCH',
      token: adminToken,
      body: { isActive: false }
    });
    assert.equal(offMonthly.status, 200);

    // User app sees subscriptionsEnabled: false and empty plans
    const allOff = await requestJson(baseUrl, '/api/subscriptions');
    assert.equal(allOff.status, 200);
    assert.equal(allOff.data.subscriptionsEnabled, false);
    assert.equal(allOff.data.plans.length, 0);

    // Admin still sees both plans
    const adminList = await requestJson(baseUrl, '/api/admin/subscriptions', { token: adminToken });
    assert.equal(adminList.status, 200);
    assert.equal(adminList.data.plans.length, 2);

    // Turn weekly back on and update price
    const onWeekly = await requestJson(baseUrl, '/api/admin/subscriptions/weekly', {
      method: 'PATCH',
      token: adminToken,
      body: { isActive: true, price: 49 }
    });
    assert.equal(onWeekly.status, 200);
    assert.equal(onWeekly.data.plan.isActive, true);
  });
});
