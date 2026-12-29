const express = require('express');
const adminController = require('../controllers/adminController');
const competitionController = require('../controllers/competitionController');
const subscriptionController = require('../controllers/subscriptionController');
const appConfigController = require('../controllers/appConfigController');
const notificationController = require('../controllers/notificationController');
const maintenanceController = require('../controllers/maintenanceController');
const { requireAdmin } = require('../middleware/authMiddleware');
const { uploadTemplateImage } = require('../middleware/uploadMiddleware');

const router = express.Router();

router.post('/login', adminController.login);
router.get('/me', requireAdmin, adminController.getAdminMe);
router.get('/stats', requireAdmin, adminController.getDashboardStats);
router.get('/logins', requireAdmin, adminController.listLogins);

router.get('/users', requireAdmin, adminController.listUsers);
router.patch('/users/:id', requireAdmin, adminController.updateUser);

router.get('/templates', requireAdmin, adminController.listTemplatesAdmin);
router.post('/templates', requireAdmin, uploadTemplateImage, adminController.createAdminTemplate);
router.patch('/templates/:id', requireAdmin, uploadTemplateImage, adminController.updateAdminTemplate);
router.delete('/templates/:id', requireAdmin, adminController.deleteAdminTemplate);

router.get('/competitions', requireAdmin, competitionController.listCompetitions);
router.get('/competitions/scoreboard', requireAdmin, competitionController.getScoreboard);
router.post('/competitions', requireAdmin, adminController.createCompetition);
router.patch('/competitions/:id', requireAdmin, adminController.updateCompetition);
router.delete('/competitions/:id', requireAdmin, adminController.deleteCompetition);

router.get('/subscriptions', requireAdmin, subscriptionController.listAllPlansAdmin);
router.patch('/subscriptions/:idOrCode', requireAdmin, subscriptionController.updatePlan);

router.get('/subscribers', requireAdmin, subscriptionController.listSubscribersAdmin);
router.patch('/subscribers/:id', requireAdmin, subscriptionController.updateSubscriberAdmin);
router.delete('/subscribers/:id', requireAdmin, subscriptionController.deleteSubscriberAdmin);

router.get('/app-update', requireAdmin, appConfigController.getAppUpdateAdmin);
router.patch('/app-update', requireAdmin, appConfigController.updateAppUpdate);

router.get('/notifications', requireAdmin, notificationController.listNotificationsAdmin);
router.post('/notifications/send', requireAdmin, notificationController.sendAdminNotification);

router.get('/maintenance', requireAdmin, maintenanceController.getMaintenanceAdmin);
router.patch('/maintenance', requireAdmin, maintenanceController.updateMaintenance);

module.exports = router;
