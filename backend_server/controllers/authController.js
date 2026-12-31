const { createHash, randomInt, timingSafeEqual } = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Otp = require('../models/Otp');
const User = require('../models/User');
const LoginLog = require('../models/LoginLog');
const { sendOtpEmail } = require('../services/mailerService');

const OTP_LIFETIME_MS = 10 * 60 * 1000;
const OTP_RESEND_INTERVAL_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEMO_REVIEW_EMAIL = (process.env.DEMO_REVIEW_EMAIL || 'playreview@caratonetechnologies.com')
  .trim()
  .toLowerCase();
const DEMO_REVIEW_OTP = (process.env.DEMO_REVIEW_OTP || '123456').trim();
const PROFILE_FIELD_LIMITS = {
  displayName: 80,
  purpose: 60,
  religion: 60,
  language: 60
};

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function hashOtp(otp) {
  return createHash('sha256').update(otp).digest('hex');
}

function resolveProfilePicUrl(rawUrl, req) {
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

function publicUser(user, req) {
  return {
    id: user._id,
    displayName: user.displayName,
    email: user.email,
    profilePic: resolveProfilePicUrl(user.profilePic || '', req),
    isVerified: user.isVerified,
    purpose: user.purpose,
    religion: user.religion,
    language: user.language,
    isPremium: user.isPremium,
    isBlocked: Boolean(user.isBlocked),
    loginCount: Number(user.loginCount) || 0,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt
  };
}

function createToken(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters');
  }

  return jwt.sign({ email: user.email }, secret, {
    subject: user._id.toString(),
    expiresIn: process.env.JWT_EXPIRES_IN || '7d'
  });
}

async function sendOtp(req, res, next) {
  try {
    const body = req.body || {};
    const email = normalizeEmail(body.email);
    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
      return res.status(400).json({ message: 'A valid email is required' });
    }

    if (DEMO_REVIEW_EMAIL && email === DEMO_REVIEW_EMAIL) {
      return res.status(200).json({ message: 'OTP sent to your email' });
    }

    const previousOtp = await Otp.findOne({ email });
    if (
      previousOtp &&
      Date.now() - previousOtp.createdAt.getTime() < OTP_RESEND_INTERVAL_MS
    ) {
      return res.status(429).json({ message: 'Please wait before requesting another OTP' });
    }

    const otp = randomInt(100000, 1000000).toString();
    await Otp.deleteMany({ email });
    await Otp.create({
      email,
      otp: hashOtp(otp),
      expiresAt: new Date(Date.now() + OTP_LIFETIME_MS)
    });

    const isDevOtpFallback =
      process.env.NODE_ENV === 'development' && process.env.DEV_RETURN_OTP === 'true';
    let deliveredViaEmail = true;

    try {
      await sendOtpEmail(email, otp);
    } catch (mailError) {
      if (!isDevOtpFallback) {
        // Remove the unsent OTP so the user is not locked behind the 30s cooldown.
        await Otp.deleteMany({ email }).catch(() => {});
        throw mailError;
      }
      deliveredViaEmail = false;
      console.warn(`[DEV OTP] SMTP failed (${mailError.message}); OTP for ${email}: ${otp}`);
    }

    const responseBody = {
      message: deliveredViaEmail ? 'OTP sent to your email' : 'OTP generated (dev fallback)'
    };
    if (isDevOtpFallback) {
      if (deliveredViaEmail) {
        console.log(`[DEV OTP] OTP for ${email}: ${otp}`);
      }
      responseBody.devOtp = otp;
    }
    return res.status(200).json(responseBody);
  } catch (error) {
    return next(error);
  }
}

async function verifyOtp(req, res, next) {
  try {
    const body = req.body || {};
    const email = normalizeEmail(body.email);
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    if (!EMAIL_PATTERN.test(email) || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ message: 'A valid email and 6-digit OTP are required' });
    }

    const isDemoReviewer = Boolean(DEMO_REVIEW_EMAIL && email === DEMO_REVIEW_EMAIL);
    if (isDemoReviewer) {
      if (otp !== DEMO_REVIEW_OTP) {
        return res.status(400).json({ message: 'OTP is invalid or expired' });
      }
    } else {
      const record = await Otp.findOne({ email, expiresAt: { $gt: new Date() } });
      if (!record) {
        return res.status(400).json({ message: 'OTP is invalid or expired' });
      }
      if (record.attempts >= OTP_MAX_ATTEMPTS) {
        return res.status(429).json({ message: 'Too many incorrect OTP attempts; request a new code' });
      }

      const expectedHash = Buffer.from(record.otp, 'hex');
      const receivedHash = Buffer.from(hashOtp(otp), 'hex');
      if (
        expectedHash.length !== receivedHash.length ||
        !timingSafeEqual(expectedHash, receivedHash)
      ) {
        record.attempts += 1;
        await record.save();
        return res.status(400).json({ message: 'OTP is invalid or expired' });
      }
    }

    let user = await User.findOne({ email });
    let isNewUser = false;
    if (!user) {
      try {
        user = await User.create({
          displayName: email.slice(0, email.indexOf('@')).slice(0, 80),
          email,
          isVerified: true
        });
        isNewUser = true;
      } catch (error) {
        if (error.code !== 11000) {
          throw error;
        }
        user = await User.findOne({ email });
        if (!user) {
          throw error;
        }
      }
    } else if (user.isBlocked) {
      return res.status(403).json({ message: 'Your account has been suspended' });
    } else if (!user.isVerified) {
      user.isVerified = true;
      await user.save();
    }

    user.loginCount = (Number(user.loginCount) || 0) + 1;
    user.lastLoginAt = new Date();
    if (typeof user.save === 'function') {
      await user.save();
    }

    await LoginLog.create({
      userId: user._id,
      email: user.email,
      displayName: user.displayName || '',
      isNewUser,
      ip: req.ip || '',
      userAgent: (req.get('user-agent') || '').slice(0, 300),
      loggedInAt: user.lastLoginAt
    }).catch((err) => {
      console.warn('Failed to write login log:', err.message);
    });

    await Otp.deleteMany({ email });

    return res.status(200).json({
      message: 'Login successful',
      isNewUser,
      token: createToken(user),
      user: publicUser(user)
    });
  } catch (error) {
    return next(error);
  }
}

async function findAuthenticatedUser(req, res) {
  const userId = req.auth && req.auth.userId;
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    res.status(401).json({ message: 'Invalid or expired token' });
    return null;
  }

  const user = await User.findById(userId);
  if (!user) {
    res.status(404).json({ message: 'User not found' });
    return null;
  }
  if (user.isBlocked) {
    res.status(403).json({ message: 'Your account has been suspended' });
    return null;
  }

  return user;
}

/**
 * Returns the authenticated user's profile.
 */
async function getMe(req, res, next) {
  try {
    const user = await findAuthenticatedUser(req, res);
    if (!user) {
      return undefined;
    }

    return res.status(200).json({ user: publicUser(user, req) });
  } catch (error) {
    return next(error);
  }
}

/**
 * Updates allowed profile fields for the authenticated user.
 */
async function updateMe(req, res, next) {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ message: 'Request body must be a JSON object' });
    }

    const updates = {};
    for (const [field, maxLength] of Object.entries(PROFILE_FIELD_LIMITS)) {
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

    if (Object.prototype.hasOwnProperty.call(body, 'profilePic')) {
      if (typeof body.profilePic !== 'string') {
        return res.status(400).json({ message: 'profilePic must be a string' });
      }
      const trimmedPic = body.profilePic.trim();
      if (trimmedPic.length > 1000) {
        return res.status(400).json({ message: 'profilePic must be at most 1000 characters' });
      }
      updates.profilePic = trimmedPic;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        message: 'Provide at least one profile field to update: displayName, purpose, religion, language, profilePic'
      });
    }

    const user = await findAuthenticatedUser(req, res);
    if (!user) {
      return undefined;
    }

    Object.assign(user, updates);
    await user.save();

    return res.status(200).json({
      message: 'Profile updated',
      user: publicUser(user, req)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Uploads and saves the authenticated user's profile picture.
 */
async function uploadProfilePic(req, res, next) {
  try {
    const files = req.files || {};
    const file =
      (Array.isArray(files.image) && files.image[0]) ||
      (Array.isArray(files.thumbnail) && files.thumbnail[0]) ||
      (Array.isArray(files.media) && files.media[0]) ||
      (Array.isArray(files.file) && files.file[0]) ||
      null;

    if (!file) {
      return res.status(400).json({ message: 'Profile image file is required' });
    }

    const user = await findAuthenticatedUser(req, res);
    if (!user) {
      return undefined;
    }

    user.profilePic = `/uploads/templates/${file.filename}`;
    await user.save();

    return res.status(200).json({
      message: 'Profile picture updated',
      profilePic: resolveProfilePicUrl(user.profilePic, req),
      user: publicUser(user, req)
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = { sendOtp, verifyOtp, getMe, updateMe, uploadProfilePic };
