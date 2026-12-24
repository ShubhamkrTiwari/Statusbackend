const express = require('express');
const notificationController = require('../controllers/notificationController');
const { requireAuth } = require('../middleware/authMiddleware');

const router = express.Router();

router.post('/register-token', requireAuth, notificationController.registerFcmToken);
router.delete('/register-token', requireAuth, notificationController.removeFcmToken);

module.exports = router;
