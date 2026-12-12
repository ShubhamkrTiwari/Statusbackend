const express = require('express');
const notImplemented = require('../controllers/notImplemented');

const router = express.Router();

router.get('/', notImplemented);
router.post('/', notImplemented);

module.exports = router;
