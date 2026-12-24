const express = require('express');
const subscriptionController = require('../controllers/subscriptionController');

const router = express.Router();

router.get('/', subscriptionController.listActivePlans);
router.get('/plans', subscriptionController.listActivePlans);

module.exports = router;
