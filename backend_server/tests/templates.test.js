const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';

const Template = require('../models/Template');
const User = require('../models/User');
const { UPLOAD_DIR } = require('../middleware/uploadMiddleware');
const { app } = require('../server');

function makeToken(user) {
  return jwt.sign({ email: user.email }, process.env.JWT_SECRET, {
    subject: user._id.toString(),
    expiresIn: '1h'
  });
}

function makeInMemoryStore() {
  const docs = [];

  function matchesFilter(doc, filter = {}) {
    return Object.entries(filter).every(([key, value]) => {
      if (key === '_id') {
        return doc._id.toString() === value.toString();
      }
      if (key === 'createdBy') {
        return doc.createdBy && doc.createdBy.toString() === value.toString();
      }
      if (key === 'likedBy') {
        const likedStrings = (doc.likedBy || []).map((id) => id.toString());
        if (value && typeof value === 'object' && value.$ne !== undefined) {
          return !likedStrings.includes(value.$ne.toString());
        }
        return likedStrings.includes(value.toString());
      }
      return doc[key] === value;
    });
  }

  return {
    docs,
    create: async (payload) => {
      const doc = {
        _id: new mongoose.Types.ObjectId(),
        title: payload.title || '',
        quote: payload.quote || '',
        author: payload.author || 'User',
        category: payload.category || 'All',
        language: payload.language || 'Hindi',
        imageUrl: payload.imageUrl || '',
        fontFamily: payload.fontFamily || 'Poppins',
        likesCount: 0,
        likedBy: [],
        createdBy: payload.createdBy || null,
        createdAt: new Date(Date.now() + docs.length * 1000)
      };
      docs.push(doc);
      return doc;
    },
    find: (filter = {}) => {
      let result = docs.filter((doc) => matchesFilter(doc, filter));
      return {
        sort(sortSpec) {
          if (sortSpec && sortSpec.createdAt === -1) {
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
        }
      };
    },
    countDocuments: async (filter = {}) => docs.filter((doc) => matchesFilter(doc, filter)).length,
    findById: async (id) => docs.find((doc) => doc._id.toString() === id.toString()) || null,
    findOneAndUpdate: async (filter, update) => {
      const doc = docs.find((item) => matchesFilter(item, filter));
      if (!doc) {
        return null;
      }
      if (update.$pull && update.$pull.likedBy) {
        const target = update.$pull.likedBy.toString();
        doc.likedBy = doc.likedBy.filter((id) => id.toString() !== target);
      }
      if (update.$addToSet && update.$addToSet.likedBy) {
        const target = update.$addToSet.likedBy.toString();
        if (!doc.likedBy.some((id) => id.toString() === target)) {
          doc.likedBy.push(target);
        }
      }
      if (update.$inc && typeof update.$inc.likesCount === 'number') {
        doc.likesCount = Math.max(0, (doc.likesCount || 0) + update.$inc.likesCount);
      }
      return doc;
    },
    deleteOne: async (filter) => {
      const idx = docs.findIndex((doc) => matchesFilter(doc, filter));
      if (idx === -1) {
        return { deletedCount: 0 };
      }
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    }
  };
}

test('Templates feed, upload, like, and delete suite', async (t) => {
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
    templateCreate: Template.create,
    templateFind: Template.find,
    templateCountDocuments: Template.countDocuments,
    templateFindById: Template.findById,
    templateFindOneAndUpdate: Template.findOneAndUpdate,
    templateDeleteOne: Template.deleteOne,
    userFindById: User.findById
  };

  let store;
  const alice = {
    _id: new mongoose.Types.ObjectId(),
    displayName: 'Alice',
    email: 'alice@example.com',
    language: 'Hindi'
  };
  const bob = {
    _id: new mongoose.Types.ObjectId(),
    displayName: 'Bob',
    email: 'bob@example.com',
    language: 'English'
  };

  t.beforeEach(() => {
    store = makeInMemoryStore();
    Template.create = store.create;
    Template.find = store.find;
    Template.countDocuments = store.countDocuments;
    Template.findById = store.findById;
    Template.findOneAndUpdate = store.findOneAndUpdate;
    Template.deleteOne = store.deleteOne;
    User.findById = async (id) => {
      if (id.toString() === alice._id.toString()) return alice;
      if (id.toString() === bob._id.toString()) return bob;
      return null;
    };
  });

  t.after(() => {
    Template.create = original.templateCreate;
    Template.find = original.templateFind;
    Template.countDocuments = original.templateCountDocuments;
    Template.findById = original.templateFindById;
    Template.findOneAndUpdate = original.templateFindOneAndUpdate;
    Template.deleteOne = original.templateDeleteOne;
    User.findById = original.userFindById;
  });

  await t.test('Uploaded JSON template by one user appears in all users feed newest first', async () => {
    const aliceToken = makeToken(alice);
    const bobToken = makeToken(bob);

    const create1 = await fetch(`${baseUrl}/api/templates`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`
      },
      body: JSON.stringify({
        title: 'Morning Quote',
        quote: 'Subah ki shuruat muskurahat ke saath karein',
        category: 'Motivation',
        language: 'Hindi'
      })
    });
    assert.equal(create1.status, 201);
    const data1 = await create1.json();
    assert.equal(data1.template.author, 'Alice');
    assert.equal(data1.template.category, 'Motivation');

    const create2 = await fetch(`${baseUrl}/api/templates`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`
      },
      body: JSON.stringify({
        quote: 'Stay consistent every day',
        category: 'Business',
        imageUrl: 'https://example.com/banner.png'
      })
    });
    assert.equal(create2.status, 201);

    // Guest or any user sees all templates newest-first
    const feedRes = await fetch(`${baseUrl}/api/templates`);
    assert.equal(feedRes.status, 200);
    const feed = await feedRes.json();
    assert.equal(feed.templates.length, 2);
    assert.equal(feed.templates[0].author, 'Bob');
    assert.equal(feed.templates[1].author, 'Alice');
    assert.equal(feed.pagination.total, 2);
    assert.equal(feed.pagination.hasMore, false);

    // Category filter and mine=true filter work
    const filteredRes = await fetch(`${baseUrl}/api/templates?category=Motivation`);
    const filtered = await filteredRes.json();
    assert.equal(filtered.templates.length, 1);
    assert.equal(filtered.templates[0].title, 'Morning Quote');

    const mineRes = await fetch(`${baseUrl}/api/templates?mine=true`, {
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    const mine = await mineRes.json();
    assert.equal(mine.templates.length, 1);
    assert.equal(mine.templates[0].createdBy, alice._id.toString());
  });

  await t.test('Multipart image upload saves file, serves via /uploads, and deletes cleanly', async () => {
    const aliceToken = makeToken(alice);
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    const form = new FormData();
    form.append('title', 'Festival Poster');
    form.append('category', 'Festival');
    form.append('image', new Blob([pngBytes], { type: 'image/png' }), 'poster.png');

    const uploadRes = await fetch(`${baseUrl}/api/templates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: form
    });
    assert.equal(uploadRes.status, 201);
    const uploadData = await uploadRes.json();
    assert.match(uploadData.template.imageUrl, /^http:\/\/127\.0\.0\.1:\d+\/uploads\/templates\/.+\.png$/);

    const filename = path.basename(uploadData.template.imageUrl);
    const diskPath = path.join(UPLOAD_DIR, filename);
    createdFiles.push(diskPath);
    assert.equal(fs.existsSync(diskPath), true);

    const staticRes = await fetch(uploadData.template.imageUrl);
    assert.equal(staticRes.status, 200);
    const fetchedBytes = Buffer.from(await staticRes.arrayBuffer());
    assert.deepEqual(fetchedBytes, pngBytes);

    // Non-owner cannot delete
    const bobDelete = await fetch(`${baseUrl}/api/templates/${uploadData.template.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${makeToken(bob)}` }
    });
    assert.equal(bobDelete.status, 403);

    // Owner can delete and uploaded file is removed from disk
    const aliceDelete = await fetch(`${baseUrl}/api/templates/${uploadData.template.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    assert.equal(aliceDelete.status, 200);
    assert.equal(fs.existsSync(diskPath), false);
  });

  await t.test('Rejects invalid file types and invalid URLs cleanly', async () => {
    const aliceToken = makeToken(alice);

    const badForm = new FormData();
    badForm.append('quote', 'Bad file');
    badForm.append('image', new Blob(['not an image'], { type: 'text/plain' }), 'evil.txt');
    const badFileRes = await fetch(`${baseUrl}/api/templates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: badForm
    });
    assert.equal(badFileRes.status, 400);

    const badUrlRes = await fetch(`${baseUrl}/api/templates`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`
      },
      body: JSON.stringify({ imageUrl: 'javascript:alert(1)' })
    });
    assert.equal(badUrlRes.status, 400);

    const emptyRes = await fetch(`${baseUrl}/api/templates`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`
      },
      body: JSON.stringify({ title: 'Only title' })
    });
    assert.equal(emptyRes.status, 400);
  });

  await t.test('Toggles like per user and reflects isLiked in shared feed', async () => {
    const aliceToken = makeToken(alice);
    const bobToken = makeToken(bob);

    const createRes = await fetch(`${baseUrl}/api/templates`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`
      },
      body: JSON.stringify({ quote: 'Likeable quote' })
    });
    const { template } = await createRes.json();

    const bobLike = await fetch(`${baseUrl}/api/templates/like`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`
      },
      body: JSON.stringify({ templateId: template.id })
    });
    assert.equal(bobLike.status, 200);
    const bobLikeData = await bobLike.json();
    assert.equal(bobLikeData.liked, true);
    assert.equal(bobLikeData.likesCount, 1);

    const feedForBob = await (
      await fetch(`${baseUrl}/api/templates`, { headers: { Authorization: `Bearer ${bobToken}` } })
    ).json();
    assert.equal(feedForBob.templates[0].isLiked, true);

    const feedForAlice = await (
      await fetch(`${baseUrl}/api/templates`, { headers: { Authorization: `Bearer ${aliceToken}` } })
    ).json();
    assert.equal(feedForAlice.templates[0].isLiked, false);

    // Second like from Bob toggles back to unliked
    const bobUnlike = await fetch(`${baseUrl}/api/templates/${template.id}/like`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobToken}` }
    });
    assert.equal(bobUnlike.status, 200);
    const unlikeData = await bobUnlike.json();
    assert.equal(unlikeData.liked, false);
    assert.equal(unlikeData.likesCount, 0);
  });
});
