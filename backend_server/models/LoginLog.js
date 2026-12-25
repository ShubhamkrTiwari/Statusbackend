const mongoose = require('mongoose');

const loginLogSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true, index: true },
  displayName: { type: String, trim: true, default: '' },
  isNewUser: { type: Boolean, default: false },
  ip: { type: String, trim: true, default: '' },
  userAgent: { type: String, trim: true, default: '' },
  loggedInAt: { type: Date, default: Date.now, index: true }
});

loginLogSchema.index({ loggedInAt: -1 });

module.exports = mongoose.model('LoginLog', loginLogSchema);
