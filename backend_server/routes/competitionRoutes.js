const express = require('express');
const competitionController = require('../controllers/competitionController');
const { requireAuth, optionalAuth } = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/', competitionController.listCompetitions);
router.get('/scoreboard', optionalAuth, competitionController.getScoreboard);
router.get('/my-stats', requireAuth, competitionController.getMyCompetitionStats);

module.exports = router;
