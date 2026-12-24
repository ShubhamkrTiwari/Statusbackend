const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { isPushConfigured, sendMulticastNotification } = require('../services/pushService');

const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;

function formatNotification(doc) {
  return {
    id: doc._id,
    title: doc.title,
    body: doc.body,
    imageUrl: doc.imageUrl || '',
    target: doc.target,
    recipientUserId: doc.recipientUserId || null,
    sentCount: doc.sentCount || 0,
    failureCount: doc.failureCount || 0,
    totalTokens: doc.totalTokens || 0,
    status: doc.status,
    createdAt: doc.createdAt
  };
}

/**
 * Registers the authenticated user's FCM device token for push notifications.
 */
async function registerFcmToken(req, res, next) {
  try {
    const userId = req.auth && req.auth.userId;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    const token = req.body && typeof req.body.token === 'string' ? req.body.token.trim() : '';
    if (!token || token.length < 10 || token.length > 4096) {
      return res.status(400).json({ message: 'A valid FCM token is required' });
    }

    const user = await User.findByIdAndUpdate(
      userId,
      { $addToSet: { fcmTokens: token } },
      { new: true }
    );
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.status(200).json({ message: 'FCM token registered' });
  } catch (error) {
    return next(error);
  }
}

/**
 * Removes an FCM device token (e.g. on logout).
 */
async function removeFcmToken(req, res, next) {
  try {
    const userId = req.auth && req.auth.userId;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    const token = req.body && typeof req.body.token === 'string' ? req.body.token.trim() : '';
    if (!token) {
      return res.status(400).json({ message: 'FCM token is required' });
    }

    await User.findByIdAndUpdate(userId, { $pull: { fcmTokens: token } });
    return res.status(200).json({ message: 'FCM token removed' });
  } catch (error) {
    return next(error);
  }
}

/**
 * Lists notification history and FCM readiness for the admin app.
 */
async function listNotificationsAdmin(req, res, next) {
  try {
    const parsedLimit = Number.parseInt(req.query && req.query.limit, 10);
    const limit = Number.isInteger(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 100) : 20;

    const [docs, usersWithTokens] = await Promise.all([
      Notification.find({}).sort({ createdAt: -1 }).limit(limit),
      User.find({ fcmTokens: { $exists: true, $ne: [] } }, { fcmTokens: 1 })
    ]);

    const registeredDevicesCount = usersWithTokens.reduce(
      (sum, u) => sum + (Array.isArray(u.fcmTokens) ? u.fcmTokens.length : 0),
      0
    );

    return res.status(200).json({
      pushConfigured: isPushConfigured(),
      registeredDevicesCount,
      notifications: docs.map(formatNotification)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Sends a push notification from the admin app to all users, premium users, or one user.
 */
async function sendAdminNotification(req, res, next) {
  try {
    const bodyObj = req.body;
    if (!bodyObj || typeof bodyObj !== 'object' || Array.isArray(bodyObj)) {
      return res.status(400).json({ message: 'Request body must be a JSON object' });
    }

    const title = typeof bodyObj.title === 'string' ? bodyObj.title.trim() : '';
    const messageBody = typeof bodyObj.body === 'string' ? bodyObj.body.trim() : '';
    const imageUrl = typeof bodyObj.imageUrl === 'string' ? bodyObj.imageUrl.trim() : '';
    const target = typeof bodyObj.target === 'string' ? bodyObj.target.trim().toLowerCase() : 'all';
    const userId = typeof bodyObj.userId === 'string' ? bodyObj.userId.trim() : '';

    if (!title || title.length > 120) {
      return res.status(400).json({ message: 'title must be between 1 and 120 characters' });
    }
    if (!messageBody || messageBody.length > 500) {
      return res.status(400).json({ message: 'body must be between 1 and 500 characters' });
    }
    if (imageUrl && !HTTP_URL_PATTERN.test(imageUrl)) {
      return res.status(400).json({ message: 'imageUrl must be a valid http or https URL' });
    }
    if (!['all', 'premium', 'user'].includes(target)) {
      return res.status(400).json({ message: 'target must be all, premium, or user' });
    }

    const filter = { isBlocked: { $ne: true } };
    if (target === 'premium') {
      filter.isPremium = true;
    } else if (target === 'user') {
      if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({ message: 'A valid userId is required when target is user' });
      }
      filter._id = userId;
    }

    const targetUsers = await User.find(filter, { fcmTokens: 1 });
    const tokens = [];
    for (const u of targetUsers) {
      if (Array.isArray(u.fcmTokens)) {
        tokens.push(...u.fcmTokens);
      }
    }
    const uniqueTokens = [...new Set(tokens.filter(Boolean))];

    const result = await sendMulticastNotification({
      tokens: uniqueTokens,
      title,
      body: messageBody,
      imageUrl,
      data: bodyObj.data
    });

    if (result.invalidTokens && result.invalidTokens.length > 0) {
      await User.updateMany(
        { fcmTokens: { $in: result.invalidTokens } },
        { $pull: { fcmTokens: { $in: result.invalidTokens } } }
      );
    }

    const status = !result.configured
      ? 'saved_no_fcm'
      : result.sentCount > 0 || uniqueTokens.length === 0
        ? 'sent'
        : 'failed';

    const notification = await Notification.create({
      title,
      body: messageBody,
      imageUrl,
      target,
      recipientUserId: target === 'user' ? userId : null,
      sentCount: result.sentCount,
      failureCount: result.failureCount,
      totalTokens: uniqueTokens.length,
      status
    });

    return res.status(201).json({
      message: result.configured
        ? `Notification processed (${result.sentCount}/${uniqueTokens.length} sent)`
        : 'Notification saved, but Firebase Admin credentials are not configured on server',
      pushConfigured: result.configured,
      sentCount: result.sentCount,
      failureCount: result.failureCount,
      totalTokens: uniqueTokens.length,
      notification: formatNotification(notification)
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  registerFcmToken,
  removeFcmToken,
  listNotificationsAdmin,
  sendAdminNotification
};
