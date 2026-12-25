const mongoose = require('mongoose');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const User = require('../models/User');
const UserSubscription = require('../models/UserSubscription');

const DEFAULT_PLANS = [
  {
    code: 'monthly',
    name: 'Monthly',
    price: 99,
    currency: 'INR',
    durationDays: 30,
    isActive: true,
    sortOrder: 1
  },
  {
    code: 'weekly',
    name: 'Weekly',
    price: 49,
    currency: 'INR',
    durationDays: 7,
    isActive: true,
    sortOrder: 2
  }
];

function formatPlan(doc) {
  return {
    id: doc._id,
    code: doc.code,
    name: doc.name,
    price: doc.price,
    currency: doc.currency || 'INR',
    durationDays: doc.durationDays,
    isActive: Boolean(doc.isActive),
    sortOrder: doc.sortOrder || 0,
    updatedAt: doc.updatedAt
  };
}

async function ensureDefaultPlans() {
  for (const plan of DEFAULT_PLANS) {
    await SubscriptionPlan.updateOne(
      { code: plan.code },
      { $setOnInsert: plan },
      { upsert: true }
    );
  }
}

/**
 * Returns only active subscription plans for the user app.
 */
async function listActivePlans(req, res, next) {
  try {
    await ensureDefaultPlans();
    const docs = await SubscriptionPlan.find({ isActive: true }).sort({ sortOrder: 1, price: -1 });
    return res.status(200).json({
      subscriptionsEnabled: docs.length > 0,
      plans: docs.map(formatPlan)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Returns all subscription plans (enabled and disabled) for the admin app.
 */
async function listAllPlansAdmin(req, res, next) {
  try {
    await ensureDefaultPlans();
    const docs = await SubscriptionPlan.find({}).sort({ sortOrder: 1, price: -1 });
    return res.status(200).json({
      plans: docs.map(formatPlan)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Updates a subscription plan (isActive toggle, price, name, or durationDays) by id or code.
 */
async function updatePlan(req, res, next) {
  try {
    await ensureDefaultPlans();
    const idOrCode = typeof req.params.idOrCode === 'string' ? req.params.idOrCode.trim() : '';
    if (!idOrCode) {
      return res.status(400).json({ message: 'Plan id or code is required' });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ message: 'Request body must be a JSON object' });
    }

    const updates = {};
    if (Object.prototype.hasOwnProperty.call(body, 'isActive')) {
      if (typeof body.isActive !== 'boolean') {
        return res.status(400).json({ message: 'isActive must be a boolean' });
      }
      updates.isActive = body.isActive;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'price')) {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({ message: 'price must be a non-negative number' });
      }
      updates.price = price;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'durationDays')) {
      const durationDays = Number(body.durationDays);
      if (!Number.isInteger(durationDays) || durationDays < 1) {
        return res.status(400).json({ message: 'durationDays must be a positive integer' });
      }
      updates.durationDays = durationDays;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'name')) {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 60) {
        return res.status(400).json({ message: 'name must be between 1 and 60 characters' });
      }
      updates.name = body.name.trim();
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'Provide at least one field to update' });
    }

    const filter = mongoose.Types.ObjectId.isValid(idOrCode)
      ? { _id: idOrCode }
      : { code: idOrCode.toLowerCase() };

    const plan = await SubscriptionPlan.findOne(filter);
    if (!plan) {
      return res.status(404).json({ message: 'Subscription plan not found' });
    }

    Object.assign(plan, updates);
    await plan.save();

    return res.status(200).json({
      message: 'Subscription plan updated',
      plan: formatPlan(plan)
    });
  } catch (error) {
    return next(error);
  }
}

function formatUserSubscription(doc) {
  return {
    id: doc._id,
    userId: doc.userId,
    email: doc.email,
    displayName: doc.displayName || '',
    planCode: doc.planCode,
    planName: doc.planName || doc.planCode,
    price: doc.price,
    currency: doc.currency || 'INR',
    durationDays: doc.durationDays,
    status: doc.status,
    paymentRef: doc.paymentRef || '',
    startedAt: doc.startedAt,
    expiresAt: doc.expiresAt,
    notes: doc.notes || '',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  };
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Records a user's subscription purchase/activation and sets user.isPremium = true.
 */
async function subscribeUser(req, res, next) {
  try {
    await ensureDefaultPlans();
    const userId = req.auth && req.auth.userId;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    const body = req.body || {};
    const planCode = typeof body.planCode === 'string' ? body.planCode.trim().toLowerCase() : '';
    const paymentRef = typeof body.paymentRef === 'string' ? body.paymentRef.trim().slice(0, 120) : '';
    if (!planCode) {
      return res.status(400).json({ message: 'planCode is required (monthly or weekly)' });
    }

    const [plan, user] = await Promise.all([
      SubscriptionPlan.findOne({ code: planCode, isActive: true }),
      User.findById(userId)
    ]);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (!plan) {
      return res.status(404).json({ message: 'Subscription plan is not active or not found' });
    }

    const startedAt = new Date();
    const expiresAt = new Date(startedAt.getTime() + plan.durationDays * 24 * 60 * 60 * 1000);

    const subscription = await UserSubscription.create({
      userId: user._id,
      email: user.email,
      displayName: user.displayName || '',
      planCode: plan.code,
      planName: plan.name,
      price: plan.price,
      currency: plan.currency || 'INR',
      durationDays: plan.durationDays,
      status: 'active',
      paymentRef,
      startedAt,
      expiresAt
    });

    user.isPremium = true;
    if (typeof user.save === 'function') {
      await user.save();
    }

    return res.status(201).json({
      message: 'Subscription activated',
      subscription: formatUserSubscription(subscription),
      isPremium: true
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Returns the authenticated user's subscription history and current active subscription.
 */
async function getMySubscriptions(req, res, next) {
  try {
    const userId = req.auth && req.auth.userId;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    const docs = await UserSubscription.find({ userId }).sort({ createdAt: -1 });
    const now = Date.now();
    const active = docs.find(
      (doc) => doc.status === 'active' && new Date(doc.expiresAt).getTime() > now
    );

    return res.status(200).json({
      isSubscribed: Boolean(active),
      activeSubscription: active ? formatUserSubscription(active) : null,
      history: docs.map(formatUserSubscription)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Lists all subscribed users and revenue summary for the admin app.
 */
async function listSubscribersAdmin(req, res, next) {
  try {
    const query = req.query || {};
    const filter = {};

    const status = typeof query.status === 'string' ? query.status.trim().toLowerCase() : '';
    if (['active', 'expired', 'cancelled'].includes(status)) {
      filter.status = status;
    }

    const planCode = typeof query.planCode === 'string' ? query.planCode.trim().toLowerCase() : '';
    if (planCode) {
      filter.planCode = planCode;
    }

    const search = typeof query.search === 'string' ? query.search.trim() : '';
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ email: regex }, { displayName: regex }, { paymentRef: regex }];
    }

    const parsedPage = Number.parseInt(query.page, 10);
    const parsedLimit = Number.parseInt(query.limit, 10);
    const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const limit = Number.isInteger(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 50) : 20;
    const skip = (page - 1) * limit;

    const [docs, total, totalSubscribers, activeSubscribers, revenueAgg] = await Promise.all([
      UserSubscription.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      UserSubscription.countDocuments(filter),
      UserSubscription.countDocuments({}),
      UserSubscription.countDocuments({ status: 'active' }),
      UserSubscription.aggregate([{ $group: { _id: null, totalRevenue: { $sum: '$price' } } }])
    ]);

    const totalRevenue =
      Array.isArray(revenueAgg) && revenueAgg[0] && typeof revenueAgg[0].totalRevenue === 'number'
        ? revenueAgg[0].totalRevenue
        : 0;

    return res.status(200).json({
      summary: {
        totalSubscribers,
        activeSubscribers,
        totalRevenue
      },
      subscribers: docs.map(formatUserSubscription),
      pagination: {
        page,
        limit,
        total,
        hasMore: skip + docs.length < total
      }
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Lets admin edit a user subscription (status, expiresAt, plan, price, notes) and syncs user.isPremium.
 */
async function updateSubscriberAdmin(req, res, next) {
  try {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'A valid subscription id is required' });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ message: 'Request body must be a JSON object' });
    }

    const sub = await UserSubscription.findById(id);
    if (!sub) {
      return res.status(404).json({ message: 'Subscription not found' });
    }

    let changed = false;
    if (Object.prototype.hasOwnProperty.call(body, 'status')) {
      if (!['active', 'expired', 'cancelled'].includes(body.status)) {
        return res.status(400).json({ message: 'status must be active, expired, or cancelled' });
      }
      sub.status = body.status;
      changed = true;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'expiresAt')) {
      const date = new Date(body.expiresAt);
      if (Number.isNaN(date.getTime())) {
        return res.status(400).json({ message: 'expiresAt must be a valid date' });
      }
      sub.expiresAt = date;
      changed = true;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'price')) {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({ message: 'price must be a non-negative number' });
      }
      sub.price = price;
      changed = true;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'notes')) {
      if (typeof body.notes !== 'string') {
        return res.status(400).json({ message: 'notes must be a string' });
      }
      sub.notes = body.notes.trim().slice(0, 300);
      changed = true;
    }

    if (!changed) {
      return res.status(400).json({ message: 'Provide at least one field to update' });
    }

    await sub.save();

    if (Object.prototype.hasOwnProperty.call(body, 'status')) {
      const user = await User.findById(sub.userId);
      if (user) {
        if (sub.status === 'active') {
          user.isPremium = true;
        } else {
          const otherActive = await UserSubscription.countDocuments({
            userId: sub.userId,
            _id: { $ne: sub._id },
            status: 'active'
          });
          user.isPremium = otherActive > 0;
        }
        if (typeof user.save === 'function') {
          await user.save();
        }
      }
    }

    return res.status(200).json({
      message: 'Subscriber updated',
      subscription: formatUserSubscription(sub)
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Deletes a subscription record (admin only).
 */
async function deleteSubscriberAdmin(req, res, next) {
  try {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'A valid subscription id is required' });
    }

    const sub = await UserSubscription.findById(id);
    if (!sub) {
      return res.status(404).json({ message: 'Subscription not found' });
    }

    await UserSubscription.deleteOne({ _id: id });
    return res.status(200).json({ message: 'Subscription deleted' });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  DEFAULT_PLANS,
  listActivePlans,
  listAllPlansAdmin,
  updatePlan,
  subscribeUser,
  getMySubscriptions,
  listSubscribersAdmin,
  updateSubscriberAdmin,
  deleteSubscriberAdmin
};
