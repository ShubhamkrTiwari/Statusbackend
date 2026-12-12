const mongoose = require('mongoose');

const templateSchema = new mongoose.Schema({
  title: { type: String },
  quote: { type: String, required: true },
  author: { type: String, default: 'User' },
  category: { type: String, default: 'All' },
  language: { type: String, default: 'Hindi' },
  imageUrl: { type: String },
  fontFamily: { type: String, default: 'Poppins' },
  likesCount: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Template', templateSchema);
