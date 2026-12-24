const fs = require('fs');
const { cert, getApps, initializeApp } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');

const FCM_BATCH_SIZE = 500;
const INVALID_TOKEN_CODES = new Set([
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered'
]);

let initialized = false;
let initFailed = false;

function loadServiceAccount() {
  const inlineJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (inlineJson) {
    return JSON.parse(inlineJson);
  }

  const filePath = (process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '').trim();
  if (filePath && fs.existsSync(filePath)) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }

  return null;
}

function getFirebaseMessaging() {
  if (initialized) {
    return getMessaging();
  }
  if (initFailed) {
    return null;
  }

  try {
    if (getApps().length > 0) {
      initialized = true;
      return getMessaging();
    }

    const serviceAccount = loadServiceAccount();
    if (!serviceAccount) {
      return null;
    }

    initializeApp({
      credential: cert(serviceAccount)
    });
    initialized = true;
    return getMessaging();
  } catch (error) {
    initFailed = true;
    console.error('Firebase Admin initialization failed:', error.message);
    return null;
  }
}

function isPushConfigured() {
  return Boolean(getFirebaseMessaging());
}

/**
 * Sends a push notification to multiple FCM device tokens in batches of 500.
 */
async function sendMulticastNotification({ tokens, title, body, imageUrl, data }) {
  const messaging = getFirebaseMessaging();
  if (!messaging) {
    return {
      configured: false,
      sentCount: 0,
      failureCount: 0,
      invalidTokens: []
    };
  }

  const uniqueTokens = [...new Set((tokens || []).filter(Boolean))];
  if (uniqueTokens.length === 0) {
    return {
      configured: true,
      sentCount: 0,
      failureCount: 0,
      invalidTokens: []
    };
  }

  let sentCount = 0;
  let failureCount = 0;
  const invalidTokens = [];

  const stringData = {};
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const [k, v] of Object.entries(data)) {
      if (v !== undefined && v !== null) {
        stringData[String(k)] = String(v);
      }
    }
  }

  for (let i = 0; i < uniqueTokens.length; i += FCM_BATCH_SIZE) {
    const batch = uniqueTokens.slice(i, i + FCM_BATCH_SIZE);
    const message = {
      tokens: batch,
      notification: {
        title,
        body,
        ...(imageUrl ? { imageUrl } : {})
      },
      data: stringData
    };

    const response = await messaging.sendEachForMulticast(message);
    sentCount += response.successCount;
    failureCount += response.failureCount;

    response.responses.forEach((resp, idx) => {
      if (!resp.success && resp.error && INVALID_TOKEN_CODES.has(resp.error.code)) {
        invalidTokens.push(batch[idx]);
      }
    });
  }

  return {
    configured: true,
    sentCount,
    failureCount,
    invalidTokens
  };
}

module.exports = {
  isPushConfigured,
  sendMulticastNotification
};
