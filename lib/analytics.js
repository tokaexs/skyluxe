const crypto = require('crypto');
const AnalyticsEvent = require('../models/AnalyticsEvent');
const { SAFE_PROPERTY_KEYS } = require('./analyticsProperties');

const EVENT_CATEGORIES = {
  search_flights: 'flight_search',
  book_flight: 'booking_completed',
  view_jet: 'aircraft_viewed',
  charter_request: 'inquiry_submitted',
  cancel_charter: 'inquiry_cancelled',
  concierge_request: 'concierge_request_submitted',
  cancel_concierge: 'concierge_request_cancelled',
  membership_purchase: 'membership_purchased',
  membership_renew: 'membership_renewed',
  wallet_topup: 'wallet_topup',
  wallet_payment: 'wallet_payment'
};

const cleanValue = (value) => {
  if (typeof value === 'string') return value.trim().slice(0, 120);
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value) && value.length <= 30 && value.every((item) => typeof item === 'string')) {
    return value.map((item) => item.slice(0, 80));
  }
  return undefined;
};

const cleanProperties = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const output = {};
  for (const [key, raw] of Object.entries(value).slice(0, 30)) {
    if (!SAFE_PROPERTY_KEYS.has(key)) continue;
    const safe = cleanValue(raw);
    if (safe !== undefined) output[key] = safe;
  }
  return output;
};

const validKey = (value) => typeof value === 'string' && /^[A-Za-z0-9:_-]{8,128}$/.test(value);
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');

const normalizedSessionReference = (req, supplied) => {
  const secret = process.env.EVENT_SESSION_HASH_SECRET || process.env.JWT_SECRET;
  if (!secret) return undefined;
  if (validKey(supplied)) return crypto.createHmac('sha256', secret).update(`client-session:${supplied}`).digest('hex');
  if (typeof req?.sessionID === 'string' && req.sessionID) return crypto.createHmac('sha256', secret).update(req.sessionID).digest('hex');
  return undefined;
};

/**
 * Persist a privacy-minimized event. User identity, session linkage, properties,
 * and training eligibility are only stored after explicit analytics consent.
 * Legacy eventType/metadata fields remain available for existing consumers.
 */
const trackEvent = async (req, eventType, properties = {}, options = {}) => {
  try {
    const category = EVENT_CATEGORIES[eventType] || eventType;
    const analyticsConsent = req?.user?.privacy?.analyticsConsent === true;
    const userId = analyticsConsent ? (req.user._id || req.user.id) : undefined;
    const sessionReference = analyticsConsent
      ? normalizedSessionReference(req, options.sessionReference)
      : undefined;
    const safeProperties = analyticsConsent ? cleanProperties(properties) : {};

    const suppliedKey = options.eventId || req?.get?.('idempotency-key');
    const businessKey = properties?.paymentId || properties?.bookingId || properties?.requestId;
    const idempotencyKey = validKey(suppliedKey)
      ? suppliedKey
      : validKey(String(businessKey || '')) ? `${eventType}:${businessKey}` : null;
    const eventId = idempotencyKey
      ? hash(`${userId || sessionReference || 'anonymous'}:${idempotencyKey}`)
      : crypto.randomUUID();
    const source = /^[a-z0-9_-]{1,40}$/i.test(options.source || '') ? options.source : 'api';
    const occurredAt = options.occurredAt instanceof Date ? options.occurredAt : new Date();

    return await AnalyticsEvent.create({
      eventId,
      userId,
      eventType,
      eventCategory: category,
      sessionReference,
      source,
      consent: {
        analytics: analyticsConsent,
        purpose: analyticsConsent ? 'product_analytics' : 'service_operation',
        capturedAt: analyticsConsent ? occurredAt : undefined
      },
      trainingEligible: analyticsConsent,
      eventProperties: safeProperties,
      metadata: safeProperties,
      timestamp: occurredAt
    });
  } catch (error) {
    if (error?.code === 11000) return null; // Idempotent retry: the first event already exists.
    console.warn(`Analytics event write failed (${eventType}): ${error?.name || 'Error'}`);
    return null;
  }
};

module.exports = { trackEvent, cleanProperties, EVENT_CATEGORIES };
