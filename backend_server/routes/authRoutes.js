const express = require('express');
const authController = require('../controllers/authController');
const requireAuth = require('../middleware/authMiddleware');

const router = express.Router();

router.post('/send-otp', authController.sendOtp);
router.post('/verify-otp', authController.verifyOtp);
router.get('/me', requireAuth, authController.getMe);
router.patch('/me', requireAuth, authController.updateMe);
router.post('/me', requireAuth, authController.updateMe);
router.post('/update-name', requireAuth, authController.updateMe);

module.exports = router;
