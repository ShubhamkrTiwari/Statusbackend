const Competition = require('../models/Competition');

function formatCompetition(doc) {
  return {
    id: doc._id,
    rank: doc.rank,
    name: doc.name,
    score: doc.score,
    prize: doc.prize,
    videoUrl: doc.videoUrl || '',
    date: doc.date,
    createdAt: doc.createdAt
  };
}

/**
 * Lists competitions sorted by rank ascending, then newest first.
 */
async function listCompetitions(req, res, next) {
  try {
    const docs = await Competition.find({}).sort({ rank: 1, createdAt: -1 });
    return res.status(200).json({
      competitions: docs.map(formatCompetition)
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  formatCompetition,
  listCompetitions
};
