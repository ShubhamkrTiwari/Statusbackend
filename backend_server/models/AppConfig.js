const mongoose = require('mongoose');

const appConfigSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'app_update' },
    isEnabled: { type: Boolean, default: false },
    forceUpdate: { type: Boolean, default: false },
    latestVersion: { type: String, default: '1.0.0', trim: true },
    latestBuildNumber: { type: Number, default: 1, min: 1 },
    title: { type: String, default: 'Update Available', trim: true },
    message: {
      type: String,
      default: 'A new version of the app is available. Please update for the best experience.',
      trim: true
    },
    androidUrl: { type: String, default: '', trim: true },
    iosUrl: { type: String, default: '', trim: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('AppConfig', appConfigSchema);
