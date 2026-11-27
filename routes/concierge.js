const express = require('express');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const OpenAI = require('openai');
const PrivateJet = require('../models/PrivateJet');
const router = express.Router();

const openrouter = new OpenAI({
  baseURL: 'https://openrouter.ai/api/v1',
  apiKey: process.env.OPENROUTER_API_KEY,
  defaultHeaders: {
    'HTTP-Referer': 'http://localhost:5000',
    'X-Title': 'Skyluxe AI Concierge'
  }
});

const User = require('../models/User');
const ConciergeRequest = require('../models/ConciergeRequest');
const Conversation = require('../models/Conversation');
const requireAuth = require('../middleware/requireAuth');
const optionalAuth = require('../middleware/optionalAuth');
const { trackEvent } = require('../lib/analytics');
const { buildTravelItinerary, airportCode } = require('../lib/travelItinerarySearch');
const membershipPlans = require('../lib/membershipPlans');

const itinerarySearchLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: req => String(req.user?._id || req.user?.id || 'anonymous'),
  validate: false,
  message: { success: false, error: 'Travel search refresh limit reached. Please try again in a few minutes.' }
});

// ============================================================
// AI CONCIERGE
// POST /api/concierge/ai
// ============================================================
router.post('/ai/search-jets', optionalAuth, async (req, res) => {
  try {
    const {
      passengers,
      maxHourlyRate,
      type,
      amenities
    } = req.body;

    const filter = {};

    // Passenger capacity
    if (Number(passengers) > 0) {
      filter.capacity = { $gte: Number(passengers) };
    }

    // Maximum hourly budget
    if (Number(maxHourlyRate) > 0) {
      filter.hourlyRate = { $lte: Number(maxHourlyRate) };
    }

    // Jet type
    if (type && typeof type === 'string') {
      filter.type = {
        $regex: type.trim(),
        $options: 'i'
      };
    }

    // Amenities
    if (Array.isArray(amenities) && amenities.length > 0) {
      filter.amenities = {
        $all: amenities
          .filter(a => typeof a === 'string')
          .map(a => new RegExp(a.trim(), 'i'))
      };
    }

    const jets = await PrivateJet
      .find(filter)
      .sort({
        capacity: 1,
        hourlyRate: 1
      })
      .limit(10)
      .lean();

    await trackEvent(req, 'concierge_interaction', { agent: 'aircraft_search', eventCount: 1 });

    res.json({
      success: true,
      count: jets.length,
      filters: {
        passengers: passengers || null,
        maxHourlyRate: maxHourlyRate || null,
        type: type || null,
        amenities: amenities || []
      },
      jets
    });

  } catch (error) {
    console.error('AI jet search error:', error);

    res.status(500).json({
      success: false,
      error: 'Unable to search private jets'
    });
  }
});
router.post('/ai', optionalAuth, async (req, res) => {
  try {
    const { message, conversation = [] } = req.body;

    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({
        success: false,
        error: 'Message is required'
      });
    }

    if (!process.env.OPENROUTER_API_KEY) {
      console.error('OPENROUTER_API_KEY is not configured');

      return res.status(500).json({
        success: false,
        error: 'AI service is not configured'
      });
    }

    const safeConversation = Array.isArray(conversation)
      ? conversation
          .filter(
            item =>
              item &&
              (item.role === 'user' || item.role === 'assistant') &&
              typeof item.content === 'string'
          )
          .slice(-10)
      : [];

    const systemPrompt = `
You are Skyluxe AI Concierge, the premium AI travel assistant for Skyluxe.

Skyluxe is a luxury aviation and travel platform offering:

- Private jet charters
- Commercial flights
- Luxury travel planning
- Premium memberships
- Airport assistance
- Ground transportation
- Dining and entertainment
- Private chefs
- Private security
- Helicopter transfers
- Luxury destinations

PERSONALITY:

- Premium
- Professional
- Calm
- Helpful
- Concise
- Sophisticated
- Friendly

YOUR JOB:

Help Skyluxe users with:

1. Private jet recommendations
2. Commercial flight guidance
3. Destination planning
4. Membership information
5. Concierge services
6. Travel planning
7. General Skyluxe questions

IMPORTANT DATA RULES:

- Never invent real-time flight availability.
- Never invent aircraft availability.
- Never invent booking confirmations.
- Never invent prices.
- Never claim a payment was completed.
- Never claim a booking was completed unless the backend confirms it.
- Never pretend that you searched live flight data when you did not.
- Never pretend you have direct access to MongoDB.
- If a user asks for live availability, pricing, or booking, explain that Skyluxe's booking system needs to verify it.

At this stage, you are an AI assistant connected to Skyluxe's backend,
but you do not have direct database access.

RESPONSE STYLE:

Keep responses concise and premium.

Use clean formatting.

For travel recommendations, structure information clearly.

Never make up specific availability or prices.

Example:

Private Jet Recommendation

For 8 passengers, a long-range private jet would be suitable.

Possible aircraft categories:
- Gulfstream
- Bombardier Global
- Dassault Falcon

Actual aircraft availability and pricing must be confirmed
through Skyluxe's booking system.
`;

    const messages = [
      {
        role: 'system',
        content: systemPrompt
      },
      ...safeConversation,
      {
        role: 'user',
        content: message.trim()
      }
    ];

    const completion = await openrouter.chat.completions.create({
      model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      messages,
      temperature: 0.7,
      stream: false
    });

    const reply =
      completion.choices?.[0]?.message?.content ||
      'I apologize, but I was unable to process your request right now.';

    await trackEvent(req, 'concierge_interaction', { agent: 'concierge_chat', eventCount: 1 });

    return res.json({
      success: true,
      reply,
      model:
        completion.model ||
        'nvidia/nemotron-3-ultra-550b-a55b:free'
    });

  } catch (error) {
    console.error('========================================');
    console.error('SKYLUXE AI ERROR');
    console.error('========================================');
    console.error(error);
    console.error('========================================');

    return res.status(500).json({
      success: false,
      error: 'Skyluxe AI is temporarily unavailable'
    });
  }
});

// ============================================================
// EXISTING CONCIERGE ROUTES
// ============================================================

// Get all concierge requests for a user
router.get('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user._id;

    const requests = await ConciergeRequest
      .find({ user: userId })
      .sort({ createdAt: -1 });

    res.json(requests);

  } catch (error) {
    console.error('Fetch concierge requests error:', error);

    res.status(500).json({
      message: 'Server error'
    });
  }
});

// Create a new concierge request
router.post('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user._id;
    const { type, details } = req.body;

    if (!type || !details) {
      return res.status(400).json({
        message: 'Type and details are required'
      });
    }

    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({
        message: 'User not found'
      });
    }

    const request = new ConciergeRequest({
      user: user._id,
      type,
      details,
      status: 'Pending'
    });

    await request.save();

    const { trackEvent } = require('../lib/analytics');

    await trackEvent(req, 'concierge_request_submitted', { serviceType: type, requestId: String(request._id) });

    res.status(201).json(request);

  } catch (error) {
    console.error('Create concierge request error:', error);

    res.status(500).json({
      message: 'Server error'
    });
  }
});

// ============================================================
// SERVICES
// ============================================================

const VALID_SERVICES = [
  'travel_planning',
  'hotel_accommodation',
  'dining_entertainment',
  'ground_transport',
  'airport_assistance',
  'private_chef',
  'private_security',
  'helicopter_transfer'
];

router.get('/services', (req, res) => {
  res.json([
    {
      name: 'Travel Planning',
      description: 'Need help planning a luxury vacation',
      price: 250
    },
    {
      name: 'Hotel Accommodation',
      description: 'Luxury hotel booking',
      price: 150
    },
    {
      name: 'Dining & Entertainment',
      description: 'Michelin restaurant bookings',
      price: 100
    }
  ]);
});

// ============================================================
// AUTHENTICATED CONCIERGE REQUEST
// ============================================================

router.post('/request', requireAuth, async (req, res) => {
  try {
    const userId =
      req.user.userId ||
      req.user.id ||
      req.user._id;

    const { service, details } = req.body;

    if (!service || !details) {
      return res.status(400).json({
        error: 'Service and details are required'
      });
    }

    if (!VALID_SERVICES.includes(service)) {
      return res.status(400).json({
        error: 'Invalid service'
      });
    }

    const request = new ConciergeRequest({
      user: userId,
      type: service,
      details,
      status: 'Pending'
    });

    await request.save();

    const { trackEvent } = require('../lib/analytics');

    await trackEvent(req, 'concierge_request', {
      requestId: String(request._id),
      serviceType: service
    });

    res.status(201).json({
      requestId: request._id,
      status: 'pending',
      service
    });

  } catch (error) {
    console.error('Submit concierge request error:', error);

    res.status(500).json({
      error: 'Server error'
    });
  }
});

// ============================================================
// GET AUTHENTICATED CONCIERGE REQUESTS
// ============================================================

router.get('/requests', requireAuth, async (req, res) => {
  try {
    const userId =
      req.user.userId ||
      req.user.id ||
      req.user._id;

    const requests = await ConciergeRequest
      .find({ user: userId })
      .sort({ createdAt: -1 });

    res.json(
      requests.map(r => ({
        requestId: r._id,
        status: r.status.toLowerCase(),
        service: r.type
      }))
    );

  } catch (error) {
    console.error('Fetch concierge requests error:', error);

    res.status(500).json({
      error: 'Server error'
    });
  }
});

// A travel plan exists only after its concierge request has been approved and
// submitted. Public travel inventory is fetched on demand; customer data stays
// scoped to the request owner.
router.get('/requests/:id/itinerary', requireAuth, itinerarySearchLimiter, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ success: false, error: 'Invalid request id' });
  }
  try {
    const userId = req.user.userId || req.user.id || req.user._id;
    const [request, user] = await Promise.all([
      ConciergeRequest.findOne({ _id: req.params.id, user: userId, type: { $in: ['travel_planning', 'hotel_accommodation'] } }).lean(),
      User.findById(userId).select('membership preferences').lean()
    ]);
    if (!request) return res.status(404).json({ success: false, error: 'Travel plan request not found' });

    const conversation = await Conversation.findOne({
      user: userId,
      messages: { $elemMatch: { 'widgetData.result.requestId': String(request._id) } }
    }).select('messages').lean().catch(() => null);
    const approvalIndex = conversation?.messages?.findIndex(message => String(message.widgetData?.result?.requestId || '') === String(request._id)) ?? -1;
    const priorMessages = approvalIndex >= 0 ? conversation.messages.slice(0, approvalIndex).slice(-16) : [];
    const context = {
      userMessages: priorMessages.filter(message => message.sender === 'user').map(message => message.text),
      assistantMessages: priorMessages.filter(message => message.sender === 'ai').map(message => message.text)
    };
    const adultsFromRequest = Number(String(request.details).match(/\b(?:passengers|travelers|travellers|adults)\s*:\s*(\d+)/i)?.[1]);
    const requestedAdults = Math.floor(Number(req.query.adults)) || adultsFromRequest || undefined;
    const requestedOrigin = typeof req.query.origin === 'string' ? req.query.origin.trim() : '';
    if (requestedOrigin && !airportCode(requestedOrigin)) {
      return res.status(400).json({ success: false, error: 'Choose a supported departure city or airport code.' });
    }
    const itinerary = await buildTravelItinerary({ details: request.details, context, adults: requestedAdults, origin: requestedOrigin });
    const tier = String(user?.membership || '').toLowerCase().replace(/\s+/g, '_');
    const plan = membershipPlans.find(item => item.id === tier);
    return res.json({
      success: true,
      request: { id: String(request._id), status: request.status, createdAt: request.createdAt },
      membership: { tier: user?.membership || 'none', benefits: plan?.benefits || [] },
      preferences: {
        groundTransport: itinerary.trip.groundTransport || user?.preferences?.groundTransport || null,
        dining: itinerary.trip.diningPreferences || user?.preferences?.dietary || null,
        beverages: user?.preferences?.beverages || null,
        specialRequests: itinerary.trip.specialRequests || null
      },
      itinerary
    });
  } catch (error) {
    console.error('Travel itinerary generation error:', error);
    return res.status(500).json({ success: false, error: 'Unable to prepare this itinerary right now' });
  }
});

// ============================================================
// CANCEL CONCIERGE REQUEST
// ============================================================

router.post('/requests/:id/cancel', requireAuth, async (req, res) => {
  try {
    const userId =
      req.user.userId ||
      req.user.id ||
      req.user._id;

    const request = await ConciergeRequest.findOne({
      _id: req.params.id,
      user: userId
    });

    if (!request) {
      return res.status(404).json({
        error: 'Request not found'
      });
    }

    request.status = 'Cancelled';

    await request.save();

    const { trackEvent } = require('../lib/analytics');

    await trackEvent(req, 'cancel_concierge', {
      requestId: req.params.id
    });

    res.json({
      requestId: request._id,
      status: 'cancelled'
    });

  } catch (error) {
    console.error('Cancel concierge request error:', error);

    res.status(500).json({
      error: 'Server error'
    });
  }
});

// ============================================================
// EXPORT
// ============================================================

module.exports = router;
