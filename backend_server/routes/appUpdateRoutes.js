const express = require('express');
const appConfigController = require('../controllers/appConfigController');

const router = express.Router();

router.get('/', appConfigController.getAppUpdateStatus);

module.exports = router;
