const { createHash, scryptSync, timingSafeEqual } = require('crypto');
const path = require('path');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Competition = require('../models/Competition');
const LoginLog = require('../models/LoginLog');
const Template = require('../models/Template');
const User = require('../models/User');
const { UPLOAD_DIR } = require('../middleware/uploadMiddleware');
const { formatCompetition } = require('./competitionController');
const {
  formatTemplate,
  parseTemplatePayload,
  deleteTemplateAndAsset,
  safeUnlink,
  getUploadedFile
} = require('./templateController');

const ADMIN_MAX_LOGIN_ATTEMPTS = 5;
const ADMIN_LOCKOUT_MS = 15 * 60 * 1000;
const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;
const loginFailuresByIp = new Map();

const USER_STRING_LIMITS = {
  displayName: 80,
  purpose: 60,
  religion: 60,
  language: 60
};

const COMPETITION_STRING_LIMITS = {
  name: 120,
  score: 40,
  prize: 60,
  date: 40,
  videoUrl: 1000
};

function sha256Buffer(value) {
  return createHash('sha256').update(String(value)).digest();
}

function timingSafeStringEqual(a, b) {
  return timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

function verifyScryptHash(password, storedHash) {
  const parts = String(storedHash).split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePagination(query = {}) {
  const parsedPage = Number.parseInt(query.page, 10);
  const parsedLimit = Number.parseInt(query.limit, 10);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const limit =
    Number.isInteger(parsedLimit) && parsedLimit > 0
      ? Math.min(parsedLimit, MAX_PAGE_LIMIT)
      : DEFAULT_PAGE_LIMIT;
  return { page, limit, skip: (page - 1) * limit };
}

function formatAdminUser(user) {
  return {
    id: user._id,
    displayName: user.displayName,
    email: user.email,
    isVerified: Boolean(user.isVerified),
    purpose: user.purpose,
    religion: user.religion,
    language: user.language,
    isPremium: Boolean(user.isPremium),
    isBlocked: Boolean(user.isBlocked),
    loginCount: Number(user.loginCount) || 0,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
}

function getFailureRecord(ip) {
  const record = loginFailuresByIp.get(ip);
  if (!record) {
    return null;
  }
  if (Date.now() - record.firstFailedAt > ADMIN_LOCKOUT_MS) {
    loginFailuresByIp.delete(ip);
    return null;
  }
  return record;
}

function recordFailedLogin(ip) {
  const current = getFailureRecord(ip);
  if (!current) {
    loginFailuresByIp.set(ip, { count: 1, firstFailedAt: Date.now() });
    return;
  }
  current.count += 1;
}

/**
 * Authenticates an admin using configured ADMIN_EMAIL and ADMIN_PASSWORD_HASH / ADMIN_PASSWORD.
 */
async function login(req, res, next) {
  try {
    const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const adminPasswordHash = (process.env.ADMIN_PASSWORD_HASH || '').trim();
    const adminPassword = process.env.ADMIN_PASSWORD || '';

    if (!adminEmail || (!adminPasswordHash && !adminPassword)) {
      return res.status(503).json({
        message: 'Admin credentials are not configured on the server'
      });
    }

    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      throw new Error('JWT_SECRET must be set to at least 32 characters');
    }

    const clientIp = req.ip || 'unknown';
    const failureRecord = getFailureRecord(clientIp);
    if (failureRecord && failureRecord.count >= ADMIN_MAX_LOGIN_ATTEMPTS) {
      return res.status(429).json({
        message: 'Too many failed admin login attempts; please try again later'
      });
    }

    const body = req.body || {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const emailMatches = timingSafeStringEqual(email, adminEmail);
    const passwordMatches = adminPasswordHash
      ? verifyScryptHash(password, adminPasswordHash)
      : timingSafeStringEqual(password, adminPassword);

    if (!emailMatches || !passwordMatches) {
      recordFailedLogin(clientIp);
      return res.status(401).json({ message: 'Invalid admin email or password' });
    }

    loginFailuresByIp.delete(clientIp);
    const token = jwt.sign({ email: adminEmail, role: 'admin' }, process.env.JWT_SECRET, {
      subject: 'admin',
      audience: 'statusapp-admin',
      expiresIn: process.env.ADMIN_JWT_EXPIRES_IN || '12h'
    });

    return res.status(200).json({
      message: 'Admin login successful',
      token,
      admin: { email: adminEmail, role: 'admin' }
    });
  } catch (error) {
    return next(error);
  }
}

function getAdminMe(req, res) {
  return res.status(200).json({ admin: req.admin });
}

/**
 * Returns overview counts and recent activity for the admin dashboard.
 */
async function getDashboardStats(req, res, next) {
  try {
    const [
      totalUsers,
      verifiedUsers,
      premiumUsers,
      blockedUsers,
      totalTemplates,
      likesAgg,
      totalCompetitions,
      totalLogins,
      recentUserDocs,
      recentTemplateDocs,
      recentLoginDocs
    ] = await Promise.all([
      User.countDocuments({}),
      User.countDocuments({ isVerified: true }),
      User.countDocuments({ isPremium: true }),
      User.countDocuments({ isBlocked: true }),
      Template.countDocuments({}),
      Template.aggregate([{ $group: { _id: null, totalLikes: { $sum: '$likesCount' } } }]),
      Competition.countDocuments({}),
      LoginLog.countDocuments({}),
      User.find({}).sort({ createdAt: -1 }).limit(5),
      Template.find({}).sort({ createdAt: -1 }).limit(5),
      LoginLog.find({}).sort({ loggedInAt: -1 }).limit(10)
    ]);

    const totalLikes =
      Array.isArray(likesAgg) && likesAgg[0] && typeof likesAgg[0].totalLikes === 'number'
        ? likesAgg[0].totalLikes
        : 0;

    return res.status(200).json({
      stats: {
        totalUsers,
        verifiedUsers,
        premiumUsers,
        blockedUsers,
        totalTemplates,
        totalLikes,
        totalCompetitions,
        totalLogins
      },
      recentUsers: recentUserDocs.map(formatAdminUser),
      recentTemplates: recentTemplateDocs.map((doc) => formatTemplate(doc, null, req)),
      recentLogins: recentLoginDocs.map((doc) => ({
        id: doc._id,
        userId: doc.userId,
        email: doc.email,
        displayName: doc.displayName || '',
        isNewUser: Boolean(doc.isNewUser),
        ip: doc.ip || '',
        userAgent: doc.userAgent || '',
        loggedInAt: doc.loggedInAt
      }))
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Lists users with optional search, premium/blocked filters, and pagination.
 */
async function listUsers(req, res, next) {
  try {
    const query = req.query || {};
    const filter = {};

    const search = typeof query.search === 'string' ? query.search.trim() : '';
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ email: regex }, { displayName: regex }];
    }

    if (query.isPremium === 'true' || query.isPremium === 'false') {
      filter.isPremium = query.isPremium === 'true';
    }
    if (query.isBlocked === 'true' || query.isBlocked === 'false') {
      filter.isBlocked = query.isBlocked === 'true';
    }

    const { page, limit, skip } = parsePagination(query);
    const [docs, total] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      User.countDocuments(filter)
    ]);

    return res.status(200).json({
      users: docs.map(formatAdminUser),
      pagination: {
        page,
        limit,
        total,
        hasMore: skip + docs.length < total
      }
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Updates user attributes (isPremium, isBlocked, or profile fields) as an admin.
 */
async function updateUser(req, res, next) {
  try {
    const userId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'A valid user id is required' });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ message: 'Request body must be a JSON object' });
    }

    const updates = {};
    for (const flag of ['isPremium', 'isBlocked']) {
      if (Object.prototype.hasOwnProperty.call(body, flag)) {
        if (typeof body[flag] !== 'boolean') {
          return res.status(400).json({ message: `${flag} must be a boolean` });
        }
        updates[flag] = body[flag];
      }
    }

    for (const [field, maxLength] of Object.entries(USER_STRING_LIMITS)) {
      if (!Object.prototype.hasOwnProperty.call(body, field)) {
        continue;
      }
      if (typeof body[field] !== 'string') {
        return res.status(400).json({ message: `${field} must be a string` });
      }
      const trimmed = body[field].trim();
      if (!trimmed || trimmed.length > maxLength) {
        return res.status(400).json({
          message: `${field} must be between 1 and ${maxLength} characters`
        });
      }
      updates[field] = trimmed;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'Provide at least one field to update' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    Object.assign(user, updates);
    await user.save();

    return res.status(200).json({
      message: 'User updated',
      user: formatAdminUser(user)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Lists all templates with search and filtering for admin moderation.
 */
async function listTemplatesAdmin(req, res, next) {
  try {
    const query = req.query || {};
    const filter = {};

    const category = typeof query.category === 'string' ? query.category.trim() : '';
    if (category && category.toLowerCase() !== 'all') {
      filter.category = category;
    }

    const language = typeof query.language === 'string' ? query.language.trim() : '';
    if (language && language.toLowerCase() !== 'all') {
      filter.language = language;
    }

    const search = typeof query.search === 'string' ? query.search.trim() : '';
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ title: regex }, { quote: regex }, { author: regex }];
    }

    const { page, limit, skip } = parsePagination(query);
    const [docs, total] = await Promise.all([
      Template.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Template.countDocuments(filter)
    ]);

    return res.status(200).json({
      templates: docs.map((doc) => formatTemplate(doc, null, req)),
      pagination: {
        page,
        limit,
        total,
        hasMore: skip + docs.length < total
      }
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Uploads an official template (JSON or multipart image) to the global feed.
 */
async function createAdminTemplate(req, res, next) {
  const uploadedFile = getUploadedFile(req);
  try {
    const parsed = await parseTemplatePayload(req, { requireContent: true });
    if (parsed.errorStatus) {
      return res.status(parsed.errorStatus).json({ message: parsed.errorMessage });
    }
    const { fields, finalImageUrl, finalVideoUrl, mediaType } = parsed;

    const created = await Template.create({
      title: fields.title || '',
      quote: fields.quote || '',
      author: fields.author || 'CraftUs Official',
      category: fields.category || 'All',
      language: fields.language || 'Hindi',
      imageUrl: finalImageUrl || '',
      videoUrl: finalVideoUrl || '',
      mediaType: mediaType || (finalVideoUrl ? 'video' : 'image'),
      fontFamily: fields.fontFamily || 'Poppins',
      createdBy: null
    });

    return res.status(201).json({
      message: 'Official template uploaded',
      template: formatTemplate(created, null, req)
    });
  } catch (error) {
    await safeUnlink(uploadedFile && uploadedFile.path);
    return next(error);
  }
}

/**
 * Edits any template in the feed.
 */
async function updateAdminTemplate(req, res, next) {
  const uploadedFile = getUploadedFile(req);
  try {
    const templateId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(templateId)) {
      await safeUnlink(uploadedFile && uploadedFile.path);
      return res.status(400).json({ message: 'A valid template id is required' });
    }

    const template = await Template.findById(templateId);
    if (!template) {
      await safeUnlink(uploadedFile && uploadedFile.path);
      return res.status(404).json({ message: 'Template not found' });
    }

    const parsed = await parseTemplatePayload(req, { requireContent: false });
    if (parsed.errorStatus) {
      return res.status(parsed.errorStatus).json({ message: parsed.errorMessage });
    }
    const { fields, finalImageUrl, finalVideoUrl, mediaType } = parsed;

    const previousImageUrl = template.imageUrl;
    const previousVideoUrl = template.videoUrl;
    const nextQuote = fields.quote !== undefined ? fields.quote : template.quote;
    const nextImageUrl = finalImageUrl !== undefined ? finalImageUrl : template.imageUrl;
    const nextVideoUrl = finalVideoUrl !== undefined ? finalVideoUrl : template.videoUrl;

    if (!nextQuote && !nextImageUrl && !nextVideoUrl) {
      await safeUnlink(uploadedFile && uploadedFile.path);
      return res.status(400).json({ message: 'Template must retain a quote, image, or video' });
    }

    for (const field of ['title', 'quote', 'author', 'category', 'language', 'fontFamily']) {
      if (fields[field] !== undefined) {
        template[field] = fields[field];
      }
    }
    if (finalImageUrl !== undefined) {
      template.imageUrl = finalImageUrl;
    }
    if (finalVideoUrl !== undefined) {
      template.videoUrl = finalVideoUrl;
    }
    if (mediaType) {
      template.mediaType = mediaType;
    }

    await template.save();

    if (
      finalImageUrl !== undefined &&
      previousImageUrl !== finalImageUrl &&
      typeof previousImageUrl === 'string' &&
      previousImageUrl.startsWith('/uploads/templates/')
    ) {
      await safeUnlink(path.join(UPLOAD_DIR, path.basename(previousImageUrl)));
    }
    if (
      finalVideoUrl !== undefined &&
      previousVideoUrl !== finalVideoUrl &&
      typeof previousVideoUrl === 'string' &&
      previousVideoUrl.startsWith('/uploads/templates/')
    ) {
      await safeUnlink(path.join(UPLOAD_DIR, path.basename(previousVideoUrl)));
    }

    return res.status(200).json({
      message: 'Template updated',
      template: formatTemplate(template, null, req)
    });
  } catch (error) {
    await safeUnlink(uploadedFile && uploadedFile.path);
    return next(error);
  }
}

/**
 * Deletes any template (moderation) and removes its local uploaded image if present.
 */
async function deleteAdminTemplate(req, res, next) {
  try {
    const templateId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(templateId)) {
      return res.status(400).json({ message: 'A valid template id is required' });
    }

    const template = await Template.findById(templateId);
    if (!template) {
      return res.status(404).json({ message: 'Template not found' });
    }

    await deleteTemplateAndAsset(template);
    return res.status(200).json({ message: 'Template deleted' });
  } catch (error) {
    return next(error);
  }
}

function validateCompetitionBody(body, { requireName }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  const fields = {};
  if (Object.prototype.hasOwnProperty.call(body, 'rank')) {
    const rankNum = Number(body.rank);
    if (!Number.isInteger(rankNum) || rankNum < 1 || rankNum > 100000) {
      return { error: 'rank must be a positive integer' };
    }
    fields.rank = rankNum;
  }

  for (const [field, maxLength] of Object.entries(COMPETITION_STRING_LIMITS)) {
    if (!Object.prototype.hasOwnProperty.call(body, field) || body[field] === undefined || body[field] === null) {
      continue;
    }
    if (typeof body[field] !== 'string') {
      return { error: `${field} must be a string` };
    }
    const trimmed = body[field].trim();
    if (trimmed.length > maxLength) {
      return { error: `${field} must be at most ${maxLength} characters` };
    }
    if (field === 'videoUrl' && trimmed && !HTTP_URL_PATTERN.test(trimmed)) {
      return { error: 'videoUrl must be a valid http or https URL' };
    }
    fields[field] = trimmed;
  }

  if (requireName && !fields.name) {
    return { error: 'name is required' };
  }
  if (!requireName && fields.name === '') {
    return { error: 'name cannot be empty' };
  }

  return { fields };
}

/**
 * Creates a competition leaderboard entry.
 */
async function createCompetition(req, res, next) {
  try {
    const { error, fields } = validateCompetitionBody(req.body, { requireName: true });
    if (error) {
      return res.status(400).json({ message: error });
    }

    const created = await Competition.create({
      rank: fields.rank || 1,
      name: fields.name,
      score: fields.score || '1000',
      prize: fields.prize || '₹500',
      videoUrl: fields.videoUrl || '',
      date: fields.date || 'कल'
    });

    return res.status(201).json({
      message: 'Competition created',
      competition: formatCompetition(created)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Updates an existing competition entry.
 */
async function updateCompetition(req, res, next) {
  try {
    const competitionId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(competitionId)) {
      return res.status(400).json({ message: 'A valid competition id is required' });
    }

    const { error, fields } = validateCompetitionBody(req.body, { requireName: false });
    if (error) {
      return res.status(400).json({ message: error });
    }
    if (Object.keys(fields).length === 0) {
      return res.status(400).json({ message: 'Provide at least one field to update' });
    }

    const competition = await Competition.findById(competitionId);
    if (!competition) {
      return res.status(404).json({ message: 'Competition not found' });
    }

    Object.assign(competition, fields);
    await competition.save();

    return res.status(200).json({
      message: 'Competition updated',
      competition: formatCompetition(competition)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Deletes a competition entry.
 */
async function deleteCompetition(req, res, next) {
  try {
    const competitionId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(competitionId)) {
      return res.status(400).json({ message: 'A valid competition id is required' });
    }

    const competition = await Competition.findById(competitionId);
    if (!competition) {
      return res.status(404).json({ message: 'Competition not found' });
    }

    await Competition.deleteOne({ _id: competitionId });
    return res.status(200).json({ message: 'Competition deleted' });
  } catch (error) {
    return next(error);
  }
}

/**
 * Lists user login history (newest first) for the admin app.
 */
async function listLogins(req, res, next) {
  try {
    const query = req.query || {};
    const filter = {};

    const search = typeof query.search === 'string' ? query.search.trim() : '';
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ email: regex }, { displayName: regex }];
    }

    const userId = typeof query.userId === 'string' ? query.userId.trim() : '';
    if (userId) {
      if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({ message: 'A valid userId is required' });
      }
      filter.userId = userId;
    }

    const { page, limit, skip } = parsePagination(query);
    const [docs, total] = await Promise.all([
      LoginLog.find(filter).sort({ loggedInAt: -1 }).skip(skip).limit(limit),
      LoginLog.countDocuments(filter)
    ]);

    return res.status(200).json({
      logins: docs.map((doc) => ({
        id: doc._id,
        userId: doc.userId,
        email: doc.email,
        displayName: doc.displayName || '',
        isNewUser: Boolean(doc.isNewUser),
        ip: doc.ip || '',
        userAgent: doc.userAgent || '',
        loggedInAt: doc.loggedInAt
      })),
      pagination: {
        page,
        limit,
        total,
        hasMore: skip + docs.length < total
      }
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  login,
  getAdminMe,
  getDashboardStats,
  listLogins,
  listUsers,
  updateUser,
  listTemplatesAdmin,
  createAdminTemplate,
  updateAdminTemplate,
  deleteAdminTemplate,
  createCompetition,
  updateCompetition,
  deleteCompetition,
  _resetLoginFailures: () => loginFailuresByIp.clear()
};
