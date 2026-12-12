const express = require('express');
const notImplemented = require('../controllers/notImplemented');

const router = express.Router();

router.get('/', notImplemented);
router.post('/', notImplemented);
router.post('/like', notImplemented);

module.exports = router;
