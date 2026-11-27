const mongoose = require('mongoose');
const { randomUUID } = require('crypto');
const { isValidEventProperties } = require('../lib/analyticsProperties');

const EVENT_TYPES = [
  'login', 'logout', 'register', 'search_flights', 'book_flight', 'view_jet',
  'charter_request', 'cancel_charter', 'concierge_request', 'cancel_concierge',
  'membership_purchase', 'membership_renew', 'wallet_topup', 'wallet_payment',
  'loyalty_redeem', 'view_profile', 'update_profile', 'read_notification', 'page_view',
  'flight_search', 'aircraft_recommendation_generated', 'aircraft_recommendation_viewed',
  'aircraft_recommendation_selected', 'aircraft_viewed', 'inquiry_submitted',
  'booking_initiated', 'booking_completed', 'booking_cancelled', 'payment_completed',
  'payment_failed', 'membership_purchased', 'membership_upgraded', 'membership_renewed',
  'concierge_interaction', 'concierge_request_submitted', 'concierge_request_cancelled',
  'consent_updated'
];

const AnalyticsEventSchema = new mongoose.Schema({
  eventId: {
    type: String,
    required: true,
    default: randomUUID,
    maxlength: 128
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: false,
    index: true
  },
  eventType: {
    type: String,
    enum: EVENT_TYPES,
    required: true,
    index: true
  },
  eventCategory: { type: String, required: true, index: true },
  sessionReference: { type: String, maxlength: 128, index: true },
  source: { type: String, default: 'api', maxlength: 40 },
  consent: {
    analytics: { type: Boolean, default: false },
    purpose: { type: String, enum: ['service_operation', 'product_analytics'], default: 'service_operation' },
    capturedAt: { type: Date }
  },
  trainingEligible: { type: Boolean, default: false, index: true },
  eventProperties: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
    validate: { validator: isValidEventProperties, message: 'Event properties contain unsupported or invalid fields.' }
  },
  // Retained for reading legacy rows; new writes use eventProperties.
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  },
  ip: {
    type: String
  },
  userAgent: {
    type: String
  },
  timestamp: {
    type: Date,
    default: Date.now,
    index: true
  }
});

AnalyticsEventSchema.index({ eventType: 1, timestamp: -1 });
AnalyticsEventSchema.index({ userId: 1, eventType: 1 });
AnalyticsEventSchema.index({ trainingEligible: 1, eventCategory: 1, timestamp: 1 });
AnalyticsEventSchema.index({ eventId: 1 }, { unique: true, sparse: true });
AnalyticsEventSchema.pre('validate', function validateConsentEligibility(next) {
  if (this.trainingEligible && (this.consent?.analytics !== true || !this.userId)) {
    this.invalidate('trainingEligible', 'Training eligibility requires explicit consent and a verified user reference.');
  }
  next();
});

module.exports = mongoose.models.AnalyticsEvent || mongoose.model('AnalyticsEvent', AnalyticsEventSchema);
