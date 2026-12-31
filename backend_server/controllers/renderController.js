const { execFile } = require('child_process');
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Template = require('../models/Template');
const { UPLOAD_DIR } = require('../middleware/uploadMiddleware');

const RENDER_DIR = path.join(__dirname, '..', 'uploads', 'rendered');
fs.mkdirSync(RENDER_DIR, { recursive: true });

function resolveLocalUploadPath(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/uploads/templates/')) {
    return null;
  }
  const filePath = path.join(UPLOAD_DIR, path.basename(rawUrl));
  return fs.existsSync(filePath) ? filePath : null;
}

function resolveFullUrl(relativeUrl, req) {
  if (req && typeof req.get === 'function') {
    const host = req.get('host');
    if (host) {
      return `${req.protocol}://${host}${relativeUrl}`;
    }
  }
  return relativeUrl;
}

function escapeDrawtext(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:')
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ');
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const message = stderr ? stderr.split('\n').slice(-6).join(' ') : err.message;
        return reject(new Error(message || 'FFmpeg render failed'));
      }
      return resolve({ stdout, stderr });
    });
  });
}

function getRequestOverlayFile(req) {
  if (!req.files || typeof req.files !== 'object') {
    return null;
  }
  for (const field of ['image', 'thumbnail', 'overlay', 'media', 'file']) {
    if (Array.isArray(req.files[field]) && req.files[field][0]) {
      return req.files[field][0];
    }
  }
  return null;
}

/**
 * Renders a video template with its overlay image and text layers baked into a single MP4.
 */
async function renderTemplateVideo(req, res, next) {
  try {
    const templateId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(templateId)) {
      return res.status(400).json({ message: 'A valid templateId is required' });
    }

    const template = await Template.findById(templateId);
    if (!template) {
      return res.status(404).json({ message: 'Template not found' });
    }

    const videoPath = resolveLocalUploadPath(template.videoUrl);
    if (!videoPath) {
      return res.status(400).json({ message: 'Template does not have a local video file to render' });
    }

    const uploadedOverlay = getRequestOverlayFile(req);
    const overlayPath =
      (uploadedOverlay && uploadedOverlay.path) || resolveLocalUploadPath(template.imageUrl);

    fs.mkdirSync(RENDER_DIR, { recursive: true });
    const outputFilename = `${randomUUID()}.mp4`;
    const outputPath = path.join(RENDER_DIR, outputFilename);

    const args = ['-y', '-i', videoPath];
    const filterParts = [];
    let currentLabel = '0:v';

    if (overlayPath) {
      args.push('-i', overlayPath);
      const layer =
        Array.isArray(template.imageLayers) && template.imageLayers[0]
          ? template.imageLayers[0]
          : {};
      const scaleFactor = Number(layer.scale) > 0 ? Math.min(Number(layer.scale), 3) : 1;
      const overlaySize = Math.round(180 * scaleFactor);
      const offsetX = Number.isFinite(Number(layer.x)) ? Math.round(Number(layer.x)) : 0;
      const offsetY = Number.isFinite(Number(layer.y)) ? Math.round(Number(layer.y)) : 0;

      filterParts.push(`[1:v]scale=${overlaySize}:-1[ovl]`);
      filterParts.push(
        `[${currentLabel}][ovl]overlay=(main_w-overlay_w)/2+(${offsetX}):(main_h-overlay_h)/2+(${offsetY})[v_ovl]`
      );
      currentLabel = 'v_ovl';
    }

    const textLayers = Array.isArray(template.textLayers) ? template.textLayers : [];
    const customText =
      req.body && typeof req.body.text === 'string' ? req.body.text.trim() : '';

    if (textLayers.length > 0) {
      textLayers.forEach((layer, index) => {
        const text = escapeDrawtext(
          index === 0 && customText ? customText : layer && layer.text ? layer.text : ''
        );
        if (!text) {
          return;
        }
        const fontSize = Number(layer.fontSize) > 0 ? Math.round(Number(layer.fontSize) * 1.4) : 32;
        const fontColor =
          typeof layer.color === 'string' && layer.color.trim() ? layer.color.trim() : 'white';
        const offsetX = Number.isFinite(Number(layer.x)) ? Math.round(Number(layer.x)) : 0;
        const offsetY = Number.isFinite(Number(layer.y)) ? Math.round(Number(layer.y)) : 0;
        const nextLabel = `v_txt_${index}`;

        filterParts.push(
          `[${currentLabel}]drawtext=text='${text}':fontsize=${fontSize}:fontcolor=${fontColor}:x=(w-text_w)/2+(${offsetX}):y=(h-text_h)/2+(${offsetY})[${nextLabel}]`
        );
        currentLabel = nextLabel;
      });
    } else if (customText || template.quote) {
      const text = escapeDrawtext(customText || template.quote);
      filterParts.push(
        `[${currentLabel}]drawtext=text='${text}':fontsize=34:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2[v_txt]`
      );
      currentLabel = 'v_txt';
    }

    if (filterParts.length > 0) {
      args.push('-filter_complex', filterParts.join(';'), '-map', `[${currentLabel}]`, '-map', '0:a?');
    } else {
      args.push('-map', '0:v', '-map', '0:a?');
    }

    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      outputPath
    );

    await runFfmpeg(args);

    const relativeUrl = `/uploads/rendered/${outputFilename}`;
    return res.status(200).json({
      message: 'Video rendered successfully',
      videoUrl: resolveFullUrl(relativeUrl, req),
      relativeUrl
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = { renderTemplateVideo };
