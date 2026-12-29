const mongoose = require('mongoose');
const Competition = require('../models/Competition');
const Template = require('../models/Template');

const ALLOWED_PERIODS = new Set(['all', 'today', 'week', 'month']);
const ALLOWED_MEDIA_TYPES = new Set(['all', 'image', 'video']);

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

function getPeriodStartDate(period) {
  const now = new Date();
  if (period === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start;
  }
  if (period === 'week') {
    return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  }
  if (period === 'month') {
    return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }
  return null;
}

function buildRewardForRank(rank) {
  if (rank === 1) {
    return 'Exciting Surprise Award 🎁';
  }
  if (rank === 2) {
    return 'Silver Star Badge 🥈';
  }
  if (rank === 3) {
    return 'Bronze Star Badge 🥉';
  }
  return '';
}

async function computeScoreboard({ period = 'all', type = 'all', limit = 50 }) {
  const match = {
    createdBy: { $exists: true, $ne: null }
  };

  const startDate = getPeriodStartDate(period);
  if (startDate) {
    match.createdAt = { $gte: startDate };
  }

  if (type === 'image' || type === 'video') {
    match.mediaType = type;
  }

  const pipeline = [
    { $match: match },
    {
      $group: {
        _id: '$createdBy',
        photoCount: {
          $sum: { $cond: [{ $eq: ['$mediaType', 'image'] }, 1, 0] }
        },
        videoCount: {
          $sum: { $cond: [{ $eq: ['$mediaType', 'video'] }, 1, 0] }
        },
        totalUploads: { $sum: 1 },
        latestUploadAt: { $max: '$createdAt' },
        fallbackName: { $first: '$author' }
      }
    },
    { $sort: { totalUploads: -1, latestUploadAt: 1 } },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'user'
      }
    },
    {
      $unwind: {
        path: '$user',
        preserveNullAndEmptyArrays: true
      }
    },
    {
      $project: {
        _id: 0,
        userId: '$_id',
        name: { $ifNull: ['$user.name', { $ifNull: ['$fallbackName', 'User'] }] },
        photoCount: 1,
        videoCount: 1,
        totalUploads: 1,
        latestUploadAt: 1
      }
    }
  ];

  const rows = await Template.aggregate(pipeline);

  const ranked = rows.map((row, index) => {
    const rank = index + 1;
    return {
      rank,
      userId: String(row.userId),
      name: row.name || 'User',
      photoCount: row.photoCount,
      videoCount: row.videoCount,
      totalUploads: row.totalUploads,
      latestUploadAt: row.latestUploadAt,
      isWinner: rank === 1,
      reward: buildRewardForRank(rank)
    };
  });

  const totalParticipants = ranked.length;
  const totalUploadsAll = ranked.reduce((sum, item) => sum + item.totalUploads, 0);
  const topWinner = ranked.length > 0 ? ranked[0] : null;
  const scoreboard = ranked.slice(0, limit);

  return {
    ranked,
    scoreboard,
    topWinner,
    totalParticipants,
    totalUploadsAll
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

/**
 * Returns the live photo/video upload competition scoreboard.
 */
async function getScoreboard(req, res, next) {
  try {
    const rawPeriod = String(req.query.period || 'all').toLowerCase();
    const period = ALLOWED_PERIODS.has(rawPeriod) ? rawPeriod : 'all';

    const rawType = String(req.query.type || 'all').toLowerCase();
    const type = ALLOWED_MEDIA_TYPES.has(rawType) ? rawType : 'all';

    const parsedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(parsedLimit, 100)
      : 50;

    const {
      ranked,
      scoreboard,
      topWinner,
      totalParticipants,
      totalUploadsAll
    } = await computeScoreboard({ period, type, limit });

    let myRank = null;
    if (req.auth && req.auth.userId && mongoose.isValidObjectId(req.auth.userId)) {
      const myId = String(req.auth.userId);
      const found = ranked.find((entry) => entry.userId === myId);
      const topUploads = topWinner ? topWinner.totalUploads : 0;

      if (found) {
        myRank = {
          ...found,
          uploadsToTop: Math.max(0, topUploads - found.totalUploads)
        };
      } else {
        myRank = {
          rank: null,
          userId: myId,
          photoCount: 0,
          videoCount: 0,
          totalUploads: 0,
          isWinner: false,
          reward: '',
          uploadsToTop: topUploads
        };
      }
    }

    return res.status(200).json({
      period,
      type,
      prizeMessage: 'Sabse zyada photo/video upload karne wale winner ko exciting surprise award diya jayega! 🎁',
      topWinner,
      myRank,
      totalParticipants,
      totalUploadsAll,
      scoreboard
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Returns the authenticated user's own upload count and rank.
 */
async function getMyCompetitionStats(req, res, next) {
  try {
    const rawPeriod = String(req.query.period || 'all').toLowerCase();
    const period = ALLOWED_PERIODS.has(rawPeriod) ? rawPeriod : 'all';

    const { ranked, topWinner, totalParticipants } = await computeScoreboard({
      period,
      type: 'all',
      limit: 1000
    });

    const myId = String(req.auth.userId);
    const found = ranked.find((entry) => entry.userId === myId);
    const topUploads = topWinner ? topWinner.totalUploads : 0;

    return res.status(200).json({
      period,
      totalParticipants,
      rank: found ? found.rank : null,
      photoCount: found ? found.photoCount : 0,
      videoCount: found ? found.videoCount : 0,
      totalUploads: found ? found.totalUploads : 0,
      isWinner: found ? found.isWinner : false,
      reward: found ? found.reward : '',
      uploadsToTop: found ? Math.max(0, topUploads - found.totalUploads) : topUploads,
      topWinner
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  formatCompetition,
  listCompetitions,
  getScoreboard,
  getMyCompetitionStats
};
