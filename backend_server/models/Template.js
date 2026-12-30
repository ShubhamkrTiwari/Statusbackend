const mongoose = require('mongoose');

const templateSchema = new mongoose.Schema({
  title: { type: String, trim: true, default: '' },
  quote: { type: String, trim: true, default: '' },
  author: { type: String, trim: true, default: 'User' },
  category: { type: String, trim: true, default: 'All' },
  language: { type: String, trim: true, default: 'Hindi' },
  imageUrl: { type: String, trim: true, default: '' },
  videoUrl: { type: String, trim: true, default: '' },
  mediaType: { type: String, enum: ['image', 'video'], default: 'image' },
  fontFamily: { type: String, trim: true, default: 'Poppins' },
  textLayers: { type: [mongoose.Schema.Types.Mixed], default: [] },
  imageLayers: { type: [mongoose.Schema.Types.Mixed], default: [] },
  effects: { type: mongoose.Schema.Types.Mixed, default: {} },
  isEditable: { type: Boolean, default: true },
  likesCount: { type: Number, default: 0, min: 0 },
  likedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  createdAt: { type: Date, default: Date.now, index: true }
});

templateSchema.index({ createdAt: -1 });
templateSchema.index({ category: 1, language: 1, createdAt: -1 });

module.exports = mongoose.model('Template', templateSchema);
