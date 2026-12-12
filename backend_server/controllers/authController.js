const { createHash, randomInt, timingSafeEqual } = require('crypto');
const jwt = require('jsonwebtoken');
const Otp = require('../models/Otp');
const User = require('../models/User');
const { sendOtpEmail } = require('../services/mailerService');

const OTP_LIFETIME_MS = 10 * 60 * 1000;
const OTP_RESEND_INTERVAL_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function hashOtp(otp) {
  return createHash('sha256').update(otp).digest('hex');
}

function publicUser(user) {
  return {
    id: user._id,
    displayName: user.displayName,
    email: user.email,
    isVerified: user.isVerified,
    purpose: user.purpose,
    religion: user.religion,
    language: user.language,
    isPremium: user.isPremium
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

    await sendOtpEmail(email, otp);
    return res.status(200).json({ message: 'OTP sent to your email' });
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
    } else if (!user.isVerified) {
      user.isVerified = true;
      await user.save();
    }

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

module.exports = { sendOtp, verifyOtp };
