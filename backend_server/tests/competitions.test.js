const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';

const Template = require('../models/Template');
const { app } = require('../server');

async function requestJson(baseUrl, urlPath, { method = 'GET', token } = {}) {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(`${baseUrl}${urlPath}`, { method, headers });
  return { status: response.status, data: await response.json() };
}

test('Competition upload scoreboard API suite', async (t) => {
  const originalAggregate = Template.aggregate;

  const user1Id = new mongoose.Types.ObjectId();
  const user2Id = new mongoose.Types.ObjectId();
  const user3Id = new mongoose.Types.ObjectId();

  const mockRows = [
    {
      userId: user1Id,
      name: 'Rahul',
      photoCount: 10,
      videoCount: 5,
      totalUploads: 15,
      latestUploadAt: new Date('2026-12-29T10:00:00Z')
    },
    {
      userId: user2Id,
      name: 'Priya',
      photoCount: 6,
      videoCount: 4,
      totalUploads: 10,
      latestUploadAt: new Date('2026-12-29T09:00:00Z')
    },
    {
      userId: user3Id,
      name: 'Amit',
      photoCount: 2,
      videoCount: 1,
      totalUploads: 3,
      latestUploadAt: new Date('2026-12-29T08:00:00Z')
    }
  ];

  Template.aggregate = async () => mockRows;

  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    Template.aggregate = originalAggregate;
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  await t.test('GET /api/competitions/scoreboard returns ranked users and top winner', async () => {
    const { status, data } = await requestJson(baseUrl, '/api/competitions/scoreboard');
    assert.equal(status, 200);
    assert.equal(data.totalParticipants, 3);
    assert.equal(data.totalUploadsAll, 28);
    assert.equal(data.topWinner.name, 'Rahul');
    assert.equal(data.topWinner.isWinner, true);
    assert.equal(data.topWinner.rank, 1);
    assert.equal(data.topWinner.totalUploads, 15);
    assert.match(data.topWinner.reward, /Surprise Award/i);
    assert.equal(data.myRank, null);
    assert.equal(data.scoreboard.length, 3);
  });

  await t.test('GET /api/competitions/scoreboard includes myRank for authenticated user', async () => {
    const token = jwt.sign({ sub: String(user2Id), email: 'priya@example.com' }, process.env.JWT_SECRET);
    const { status, data } = await requestJson(baseUrl, '/api/competitions/scoreboard?period=week', { token });
    assert.equal(status, 200);
    assert.equal(data.period, 'week');
    assert.equal(data.myRank.name, 'Priya');
    assert.equal(data.myRank.rank, 2);
    assert.equal(data.myRank.uploadsToTop, 5);
    assert.equal(data.myRank.isWinner, false);
  });

  await t.test('GET /api/competitions/my-stats requires authentication', async () => {
    const { status } = await requestJson(baseUrl, '/api/competitions/my-stats');
    assert.equal(status, 401);
  });

  await t.test('GET /api/competitions/my-stats returns user upload counts and rank', async () => {
    const token = jwt.sign({ sub: String(user1Id), email: 'rahul@example.com' }, process.env.JWT_SECRET);
    const { status, data } = await requestJson(baseUrl, '/api/competitions/my-stats', { token });
    assert.equal(status, 200);
    assert.equal(data.rank, 1);
    assert.equal(data.photoCount, 10);
    assert.equal(data.videoCount, 5);
    assert.equal(data.totalUploads, 15);
    assert.equal(data.isWinner, true);
    assert.equal(data.uploadsToTop, 0);
  });
});
