const mongoose = require('mongoose');

const competitionSchema = new mongoose.Schema({
  rank: { type: Number, default: 1 },
  name: { type: String, required: true },
  score: { type: String, default: '1000' },
  prize: { type: String, default: '₹500' },
  videoUrl: { type: String },
  date: { type: String, default: 'कल' },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Competition', competitionSchema);
