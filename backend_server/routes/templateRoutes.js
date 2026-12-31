const express = require('express');
const templateController = require('../controllers/templateController');
const renderController = require('../controllers/renderController');
const { requireAuth, optionalAuth } = require('../middleware/authMiddleware');
const { uploadTemplateImage } = require('../middleware/uploadMiddleware');

const router = express.Router();

router.get('/', optionalAuth, templateController.getTemplates);
router.post('/', requireAuth, uploadTemplateImage, templateController.createTemplate);
router.post('/:id/render', optionalAuth, uploadTemplateImage, renderController.renderTemplateVideo);
router.post('/like', requireAuth, templateController.toggleLike);
router.post('/:id/like', requireAuth, templateController.toggleLike);
router.delete('/:id', requireAuth, templateController.deleteTemplate);

module.exports = router;
