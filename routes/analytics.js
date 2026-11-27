const express = require('express');
const rateLimit = require('express-rate-limit');
const requireAuth = require('../middleware/requireAuth');
const optionalAuth = require('../middleware/optionalAuth');
const AnalyticsEvent = require('../models/AnalyticsEvent');
const { trackEvent } = require('../lib/analytics');

const router = express.Router();
const clientEventTypes = new Set([
  'aircraft_recommendation_viewed',
  'aircraft_recommendation_selected',
  'concierge_interaction'
]);

const eventLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many analytics events. Try again shortly.' }
});

router.get('/consent', requireAuth, (req, res) => {
  res.json({
    analyticsConsent: req.user.privacy?.analyticsConsent === true,
    updatedAt: req.user.privacy?.analyticsConsentAt || null
  });
});

router.put('/consent', requireAuth, async (req, res) => {
  const { analyticsConsent } = req.body || {};
  if (typeof analyticsConsent !== 'boolean') {
    return res.status(400).json({ message: 'analyticsConsent must be a boolean.' });
  }

  try {
    req.user.privacy = {
      ...(req.user.privacy?.toObject?.() || req.user.privacy || {}),
      analyticsConsent,
      analyticsConsentAt: new Date()
    };
    await req.user.save();

    if (!analyticsConsent) {
      await AnalyticsEvent.updateMany(
        { userId: req.user._id },
        {
          $set: {
            userId: null,
            sessionReference: null,
            eventProperties: {},
            metadata: {},
            trainingEligible: false,
            'consent.analytics': false,
            'consent.purpose': 'service_operation'
          }
        }
      );
    }

    res.json({ analyticsConsent, updatedAt: req.user.privacy.analyticsConsentAt });
  } catch (error) {
    console.error('Analytics consent update error:', error?.name || 'Error');
    res.status(500).json({ message: 'Unable to update analytics consent.' });
  }
});

router.post('/events', optionalAuth, eventLimiter, async (req, res) => {
  const { eventType, eventId, eventProperties, sessionReference } = req.body || {};
  if (!clientEventTypes.has(eventType)) {
    return res.status(400).json({ message: 'Unsupported client event type.' });
  }
  if (eventId !== undefined && (typeof eventId !== 'string' || !/^[A-Za-z0-9:_-]{8,128}$/.test(eventId))) {
    return res.status(400).json({ message: 'Invalid event ID.' });
  }
  if (eventProperties !== undefined && (!eventProperties || typeof eventProperties !== 'object' || Array.isArray(eventProperties))) {
    return res.status(400).json({ message: 'eventProperties must be an object.' });
  }
  if (sessionReference !== undefined && (typeof sessionReference !== 'string' || !/^[A-Za-z0-9:_-]{8,128}$/.test(sessionReference))) {
    return res.status(400).json({ message: 'Invalid session reference.' });
  }
  if (eventType === 'aircraft_recommendation_selected' &&
      (!eventProperties?.recommendationId || !eventProperties?.selectedAircraftId)) {
    return res.status(400).json({ message: 'Recommendation and selected aircraft IDs are required.' });
  }

  const event = await trackEvent(req, eventType, eventProperties || {}, {
    eventId,
    sessionReference,
    source: 'web'
  });
  return res.status(202).json({ accepted: true, deduplicated: !event });
});

module.exports = router;
