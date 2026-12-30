const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    displayName: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    profilePic: { type: String, trim: true, default: '' },
    isVerified: { type: Boolean, default: false },
    purpose: { type: String, default: 'Personal' },
    religion: { type: String, default: 'Hindu' },
    language: { type: String, default: 'Hindi' },
    isPremium: { type: Boolean, default: true },
    isBlocked: { type: Boolean, default: false },
    loginCount: { type: Number, default: 0, min: 0 },
    lastLoginAt: { type: Date, default: null },
    fcmTokens: [{ type: String, trim: true }]
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);
