const fs = require('fs/promises');
const path = require('path');
const mongoose = require('mongoose');
const Template = require('../models/Template');
const User = require('../models/User');
const { UPLOAD_DIR, isVideoMimeType } = require('../middleware/uploadMiddleware');

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;
const STRING_LIMITS = {
  title: 120,
  quote: 1000,
  author: 80,
  category: 60,
  language: 60,
  fontFamily: 60,
  imageUrl: 1000,
  videoUrl: 1000
};

async function safeUnlink(filePath) {
  if (!filePath) {
    return;
  }
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn(`Failed to remove file ${filePath}:`, error.message);
    }
  }
}

function getUploadedFiles(req) {
  const result = {
    videoFile: null,
    imageFile: null,
    genericFile: null,
    allFiles: []
  };
  if (!req.files || typeof req.files !== 'object') {
    return result;
  }
  if (Array.isArray(req.files.video) && req.files.video[0]) {
    result.videoFile = req.files.video[0];
    result.allFiles.push(result.videoFile);
  }
  for (const field of ['image', 'thumbnail', 'overlay']) {
    if (Array.isArray(req.files[field]) && req.files[field][0]) {
      if (!result.imageFile) {
        result.imageFile = req.files[field][0];
      }
      result.allFiles.push(req.files[field][0]);
    }
  }
  for (const field of ['media', 'file']) {
    if (Array.isArray(req.files[field]) && req.files[field][0]) {
      result.genericFile = req.files[field][0];
      result.allFiles.push(result.genericFile);
      break;
    }
  }
  return result;
}

function getUploadedFile(req) {
  const { videoFile, imageFile, genericFile } = getUploadedFiles(req);
  return videoFile || imageFile || genericFile || null;
}

async function cleanupUploadedFiles(files) {
  if (!Array.isArray(files)) {
    return;
  }
  for (const file of files) {
    await safeUnlink(file && file.path);
  }
}

function resolveImageUrl(rawUrl, req) {
  if (!rawUrl) {
    return '';
  }
  if (rawUrl.startsWith('/uploads/') && req && typeof req.get === 'function') {
    const host = req.get('host');
    if (host) {
      return `${req.protocol}://${host}${rawUrl}`;
    }
  }
  return rawUrl;
}

function parseJsonField(rawValue, { expectArray = false } = {}) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return { value: expectArray ? [] : {} };
  }
  let parsed = rawValue;
  if (typeof rawValue === 'string') {
    try {
      parsed = JSON.parse(rawValue);
    } catch {
      return { error: 'must be valid JSON' };
    }
  }
  if (expectArray) {
    if (!Array.isArray(parsed)) {
      return { error: 'must be a JSON array' };
    }
  } else if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { error: 'must be a JSON object' };
  }
  return { value: parsed };
}

function formatTemplate(doc, viewerUserId, req) {
  const likedBy = Array.isArray(doc.likedBy) ? doc.likedBy : [];
  const isLiked = Boolean(
    viewerUserId && likedBy.some((id) => id && id.toString() === viewerUserId)
  );
  const resolvedImageUrl = resolveImageUrl(doc.imageUrl || '', req);
  const resolvedVideoUrl = resolveImageUrl(doc.videoUrl || '', req);
  const mediaType = doc.mediaType === 'video' || resolvedVideoUrl ? 'video' : 'image';

  return {
    id: doc._id,
    title: doc.title || '',
    quote: doc.quote || '',
    author: doc.author || 'User',
    category: doc.category || 'All',
    language: doc.language || 'Hindi',
    imageUrl: resolvedImageUrl,
    videoUrl: resolvedVideoUrl,
    mediaType,
    fontFamily: doc.fontFamily || 'Poppins',
    textLayers: Array.isArray(doc.textLayers) ? doc.textLayers : [],
    imageLayers: Array.isArray(doc.imageLayers) ? doc.imageLayers : [],
    effects: doc.effects && typeof doc.effects === 'object' ? doc.effects : {},
    isEditable: doc.isEditable !== undefined ? Boolean(doc.isEditable) : true,
    likesCount: Math.max(0, Number(doc.likesCount) || 0),
    isLiked,
    createdBy: doc.createdBy || null,
    createdAt: doc.createdAt
  };
}

/**
 * Lists uploaded templates for the shared global feed (newest first).
 */
async function getTemplates(req, res, next) {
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

    const mediaType = typeof query.mediaType === 'string' ? query.mediaType.trim().toLowerCase() : '';
    if (mediaType === 'image' || mediaType === 'video') {
      filter.mediaType = mediaType;
    }

    if (query.mine === 'true') {
      const userId = req.auth && req.auth.userId;
      if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(401).json({ message: 'Bearer token is required' });
      }
      filter.createdBy = userId;
    }

    const parsedPage = Number.parseInt(query.page, 10);
    const parsedLimit = Number.parseInt(query.limit, 10);
    const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const limit =
      Number.isInteger(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, MAX_PAGE_LIMIT)
        : DEFAULT_PAGE_LIMIT;
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      Template.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Template.countDocuments(filter)
    ]);

    const viewerUserId = req.auth && req.auth.userId ? req.auth.userId : null;
    return res.status(200).json({
      templates: docs.map((doc) => formatTemplate(doc, viewerUserId, req)),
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

async function parseTemplatePayload(req, { requireContent = true } = {}) {
  const { videoFile, imageFile, genericFile, allFiles } = getUploadedFiles(req);
  const uploadedFile = videoFile || imageFile || genericFile || null;
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const fields = {};

  for (const [field, maxLength] of Object.entries(STRING_LIMITS)) {
    if (body[field] === undefined || body[field] === null) {
      continue;
    }
    if (typeof body[field] !== 'string') {
      await cleanupUploadedFiles(allFiles);
      return { errorStatus: 400, errorMessage: `${field} must be a string` };
    }
    const trimmed = body[field].trim();
    if (trimmed.length > maxLength) {
      await cleanupUploadedFiles(allFiles);
      return {
        errorStatus: 400,
        errorMessage: `${field} must be at most ${maxLength} characters`
      };
    }
    fields[field] = trimmed;
  }

  let finalImageUrl;
  let finalVideoUrl;
  let mediaType;

  if (videoFile) {
    finalVideoUrl = `/uploads/templates/${videoFile.filename}`;
  }
  if (imageFile) {
    finalImageUrl = `/uploads/templates/${imageFile.filename}`;
  }
  if (genericFile) {
    const relativeUrl = `/uploads/templates/${genericFile.filename}`;
    if (isVideoMimeType(genericFile.mimetype)) {
      if (!finalVideoUrl) {
        finalVideoUrl = relativeUrl;
      }
    } else if (!finalImageUrl) {
      finalImageUrl = relativeUrl;
    }
  }

  if (finalImageUrl === undefined && fields.imageUrl !== undefined) {
    if (fields.imageUrl && !HTTP_URL_PATTERN.test(fields.imageUrl)) {
      await cleanupUploadedFiles(allFiles);
      return { errorStatus: 400, errorMessage: 'imageUrl must be a valid http or https URL' };
    }
    finalImageUrl = fields.imageUrl;
  }
  if (finalVideoUrl === undefined && fields.videoUrl !== undefined) {
    if (fields.videoUrl && !HTTP_URL_PATTERN.test(fields.videoUrl)) {
      await cleanupUploadedFiles(allFiles);
      return { errorStatus: 400, errorMessage: 'videoUrl must be a valid http or https URL' };
    }
    finalVideoUrl = fields.videoUrl;
  }

  if (finalVideoUrl) {
    mediaType = 'video';
  } else if (finalImageUrl) {
    mediaType = 'image';
  }

  if (requireContent && !fields.quote && !finalImageUrl && !finalVideoUrl) {
    await cleanupUploadedFiles(allFiles);
    return { errorStatus: 400, errorMessage: 'Provide a quote, image, or video' };
  }

  let textLayers;
  if (body.textLayers !== undefined) {
    const parsedText = parseJsonField(body.textLayers, { expectArray: true });
    if (parsedText.error) {
      await cleanupUploadedFiles(allFiles);
      return { errorStatus: 400, errorMessage: `textLayers ${parsedText.error}` };
    }
    textLayers = parsedText.value;
  }

  let imageLayers;
  if (body.imageLayers !== undefined) {
    const parsedImages = parseJsonField(body.imageLayers, { expectArray: true });
    if (parsedImages.error) {
      await cleanupUploadedFiles(allFiles);
      return { errorStatus: 400, errorMessage: `imageLayers ${parsedImages.error}` };
    }
    imageLayers = parsedImages.value;
  }

  let effects;
  if (body.effects !== undefined) {
    const parsedEffects = parseJsonField(body.effects, { expectArray: false });
    if (parsedEffects.error) {
      await cleanupUploadedFiles(allFiles);
      return { errorStatus: 400, errorMessage: `effects ${parsedEffects.error}` };
    }
    effects = parsedEffects.value;
  }

  let isEditable;
  if (body.isEditable !== undefined) {
    if (typeof body.isEditable === 'boolean') {
      isEditable = body.isEditable;
    } else if (typeof body.isEditable === 'string') {
      isEditable = body.isEditable.trim().toLowerCase() !== 'false';
    }
  }

  return {
    fields,
    finalImageUrl,
    finalVideoUrl,
    mediaType,
    textLayers,
    imageLayers,
    effects,
    isEditable,
    uploadedFile,
    allFiles
  };
}

async function deleteTemplateAndAsset(template) {
  await Template.deleteOne({ _id: template._id });
  for (const url of [template.imageUrl, template.videoUrl]) {
    if (typeof url === 'string' && url.startsWith('/uploads/templates/')) {
      await safeUnlink(path.join(UPLOAD_DIR, path.basename(url)));
    }
  }
}

/**
 * Uploads a new template (JSON or multipart/form-data image) to the global feed.
 */
async function createTemplate(req, res, next) {
  const uploadedFile = getUploadedFile(req);

  try {
    const userId = req.auth && req.auth.userId;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      await safeUnlink(uploadedFile && uploadedFile.path);
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    const parsed = await parseTemplatePayload(req, { requireContent: true });
    if (parsed.errorStatus) {
      return res.status(parsed.errorStatus).json({ message: parsed.errorMessage });
    }
    const {
      fields,
      finalImageUrl,
      finalVideoUrl,
      mediaType,
      textLayers,
      imageLayers,
      effects,
      isEditable
    } = parsed;

    const user = await User.findById(userId);
    if (!user) {
      await safeUnlink(uploadedFile && uploadedFile.path);
      return res.status(404).json({ message: 'User not found' });
    }
    if (user.isBlocked) {
      await safeUnlink(uploadedFile && uploadedFile.path);
      return res.status(403).json({ message: 'Your account has been suspended' });
    }

    const created = await Template.create({
      title: fields.title || '',
      quote: fields.quote || '',
      author: fields.author || user.displayName || 'User',
      category: fields.category || 'All',
      language: fields.language || user.language || 'Hindi',
      imageUrl: finalImageUrl || '',
      videoUrl: finalVideoUrl || '',
      mediaType: mediaType || (finalVideoUrl ? 'video' : 'image'),
      fontFamily: fields.fontFamily || 'Poppins',
      textLayers: Array.isArray(textLayers) ? textLayers : [],
      imageLayers: Array.isArray(imageLayers) ? imageLayers : [],
      effects: effects && typeof effects === 'object' ? effects : {},
      isEditable: isEditable !== undefined ? isEditable : true,
      createdBy: user._id
    });

    return res.status(201).json({
      message: 'Template uploaded',
      template: formatTemplate(created, user._id.toString(), req)
    });
  } catch (error) {
    await safeUnlink(uploadedFile && uploadedFile.path);
    return next(error);
  }
}

/**
 * Toggles the authenticated user's like on a template atomically.
 */
async function toggleLike(req, res, next) {
  try {
    const userId = req.auth && req.auth.userId;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    const body = req.body || {};
    const templateId =
      typeof body.templateId === 'string'
        ? body.templateId.trim()
        : typeof req.params.id === 'string'
          ? req.params.id.trim()
          : '';

    if (!mongoose.Types.ObjectId.isValid(templateId)) {
      return res.status(400).json({ message: 'A valid templateId is required' });
    }

    let liked = false;
    let updated = await Template.findOneAndUpdate(
      { _id: templateId, likedBy: userId },
      { $pull: { likedBy: userId }, $inc: { likesCount: -1 } },
      { new: true }
    );

    if (!updated) {
      updated = await Template.findOneAndUpdate(
        { _id: templateId, likedBy: { $ne: userId } },
        { $addToSet: { likedBy: userId }, $inc: { likesCount: 1 } },
        { new: true }
      );
      if (!updated) {
        return res.status(404).json({ message: 'Template not found' });
      }
      liked = true;
    }

    return res.status(200).json({
      message: liked ? 'Template liked' : 'Template unliked',
      liked,
      likesCount: Math.max(0, Number(updated.likesCount) || 0),
      template: formatTemplate(updated, userId, req)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Deletes a template uploaded by the authenticated user.
 */
async function deleteTemplate(req, res, next) {
  try {
    const userId = req.auth && req.auth.userId;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    const templateId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(templateId)) {
      return res.status(400).json({ message: 'A valid templateId is required' });
    }

    const template = await Template.findById(templateId);
    if (!template) {
      return res.status(404).json({ message: 'Template not found' });
    }

    if (!template.createdBy || template.createdBy.toString() !== userId) {
      return res.status(403).json({ message: 'You can only delete your own templates' });
    }

    await deleteTemplateAndAsset(template);

    return res.status(200).json({ message: 'Template deleted' });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getTemplates,
  createTemplate,
  toggleLike,
  deleteTemplate,
  formatTemplate,
  parseTemplatePayload,
  deleteTemplateAndAsset,
  safeUnlink,
  getUploadedFile
};
