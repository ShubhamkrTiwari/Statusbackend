const mongoose = require('mongoose');

const userSubscriptionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    displayName: { type: String, trim: true, default: '' },
    planCode: { type: String, required: true, lowercase: true, trim: true },
    planName: { type: String, trim: true, default: '' },
    price: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR', trim: true },
    durationDays: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: ['active', 'expired', 'cancelled'],
      default: 'active',
      index: true
    },
    paymentRef: { type: String, trim: true, default: '' },
    startedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    notes: { type: String, trim: true, default: '' }
  },
  { timestamps: true }
);

userSubscriptionSchema.index({ createdAt: -1 });

module.exports = mongoose.model('UserSubscription', userSubscriptionSchema);
