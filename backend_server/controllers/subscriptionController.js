const mongoose = require('mongoose');
const SubscriptionPlan = require('../models/SubscriptionPlan');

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

module.exports = {
  DEFAULT_PLANS,
  listActivePlans,
  listAllPlansAdmin,
  updatePlan
};
