const express = require('express');
const subscriptionController = require('../controllers/subscriptionController');
const { requireAuth } = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/', subscriptionController.listActivePlans);
router.get('/plans', subscriptionController.listActivePlans);
router.post('/subscribe', requireAuth, subscriptionController.subscribeUser);
router.get('/my', requireAuth, subscriptionController.getMySubscriptions);

module.exports = router;
