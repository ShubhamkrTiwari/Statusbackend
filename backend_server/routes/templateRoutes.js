const express = require('express');
const notImplemented = require('../controllers/notImplemented');
const requireAuth = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/', notImplemented);
router.post('/', requireAuth, notImplemented);
router.post('/like', requireAuth, notImplemented);

module.exports = router;
