const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const ARIS = require('../models/ARIS');
const User = require('../models/User');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const requireAuth = require('../middleware/requireAuth');

const arisQueryLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: req => String(req.user?._id || 'anonymous'),
  validate: false,
  message: { message: 'ARIS queries are temporarily rate limited. Please try again shortly.' }
});

// Middleware to check if user has executive/admin access privileges
const requireExecutiveAccess = [requireAuth, (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Administrator access is required.' });
  }
  next();
}];

// Helper to check data sufficiency
const checkDataSufficiency = async () => {
  const users = await User.countDocuments();
  const bookings = await Booking.countDocuments();
  const payments = await Payment.countDocuments();
  const searches = await ARIS.FlightSearch.countDocuments();

  const minRequired = { users: 5, bookings: 8, payments: 5, searches: 10 };
  const isSufficient = (users >= minRequired.users) && 
                       (bookings >= minRequired.bookings) && 
                       (payments >= minRequired.payments) && 
                       (searches >= minRequired.searches);

  return {
    isSufficient,
    currentCounts: { users, bookings, payments, searches },
    minRequired,
    assessment: 'Record-count checks only; this does not establish ML training-data sufficiency.'
  };
};

// 1. Get Executive metrics summary (Control Tower Dashboard)
router.get('/executive/metrics', requireExecutiveAccess, async (req, res) => {
  try {
    const sufficiency = await checkDataSufficiency();
    const totalUsers = await User.countDocuments();
    const totalBookings = await Booking.countDocuments();
    const payments = await Payment.find({ status: 'Completed' });
    const totalRevenue = payments.reduce((sum, p) => sum + p.amount, 0);

    const flightRevenue = payments.filter(p => p.type === 'flight').reduce((sum, p) => sum + p.amount, 0);
    const charterRevenue = payments.filter(p => p.type === 'charter').reduce((sum, p) => sum + p.amount, 0);
    const membershipRevenue = payments.filter(p => p.type === 'membership').reduce((sum, p) => sum + p.amount, 0);

    // Legacy insight rows do not carry provenance and must not be presented as verified.
    const insights = [];
    // Legacy ModelMetric rows contain placeholder scores; only validated registry
    // entries may be reported as trained models.
    const metrics = [];

    res.json({
      sufficiency,
      summary: {
        totalUsers,
        totalBookings,
        totalRevenue,
        revenues: {
          flight: flightRevenue,
          charter: charterRevenue,
          membership: membershipRevenue
        }
      },
      modelStatus: 'not_trained',
      insights,
      metrics
    });
  } catch (error) {
    console.error('Fetch executive metrics error:', error);
    res.status(500).json({ message: 'Server error compiling executive metrics' });
  }
});

// 2. Demand Intelligence
router.get('/demand', requireExecutiveAccess, async (req, res) => {
  try {
    res.json([]);
  } catch (error) {
    console.error('Fetch demand error:', error);
    res.status(500).json({ message: 'Server error fetching demand forecasts' });
  }
});

// 3. Pricing Insights
router.get('/pricing', requireExecutiveAccess, async (req, res) => {
  try {
    res.json([]);
  } catch (error) {
    console.error('Fetch pricing insights error:', error);
    res.status(500).json({ message: 'Server error fetching pricing insights' });
  }
});

// 4. Route recommendations
router.get('/routes', requireExecutiveAccess, async (req, res) => {
  try {
    res.json([]);
  } catch (error) {
    console.error('Fetch route recommendations error:', error);
    res.status(500).json({ message: 'Server error fetching route recommendations' });
  }
});

// 5. Fleet Analytics
router.get('/fleet', requireExecutiveAccess, async (req, res) => {
  try {
    res.json([]);
  } catch (error) {
    console.error('Fetch fleet analytics error:', error);
    res.status(500).json({ message: 'Server error fetching fleet analytics' });
  }
});

// 6. Customer Segments
router.get('/customers', requireExecutiveAccess, async (req, res) => {
  try {
    res.json([]);
  } catch (error) {
    console.error('Fetch customer segments error:', error);
    res.status(500).json({ message: 'Server error fetching customer segments' });
  }
});

// 7. Loyalty Insights
router.get('/loyalty', requireExecutiveAccess, async (req, res) => {
  try {
    const userId = req.query.user_id;
    if (!userId) {
      return res.status(400).json({ message: 'User ID is required' });
    }
    res.json(null);
  } catch (error) {
    console.error('Fetch loyalty insights error:', error);
    res.status(500).json({ message: 'Server error fetching loyalty insights' });
  }
});

// 8. Operations Alerts
router.get('/operations', requireExecutiveAccess, async (req, res) => {
  try {
    res.json([]);
  } catch (error) {
    console.error('Fetch operational alerts error:', error);
    res.status(500).json({ message: 'Server error fetching operational alerts' });
  }
});

// 9. Razorpay Payment Analytics
router.get('/payments', requireExecutiveAccess, async (req, res) => {
  try {
    const payments = await Payment.find();
    const successful = payments.filter(p => p.status === 'Completed' || p.status === 'paid');
    const refunded = payments.filter(p => p.status === 'Refunded' || p.status === 'refunded');

    const totalSuccessAmount = successful.reduce((sum, p) => sum + p.amount, 0);
    const totalRefundAmount = refunded.reduce((sum, p) => sum + p.amount, 0);

    const successRate = payments.length > 0
      ? Math.round((successful.length / payments.length) * 100)
      : null;

    res.json({
      successRate,
      transactionCount: payments.length,
      revenueBilled: totalSuccessAmount,
      refundsIssued: totalRefundAmount,
      currency: 'USD'
    });
  } catch (error) {
    console.error('Fetch payment analytics error:', error);
    res.status(500).json({ message: 'Server error compiling payment analytics' });
  }
});

// 10. Role-scoped ARIS agents answer from the admin-only observed-data tools.
router.post('/query', requireExecutiveAccess, arisQueryLimiter, async (req, res) => {
  const startedAt = Date.now();
  try {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) return res.status(400).json({ message: 'Query string is required' });
    if (query.length > 2000) return res.status(400).json({ message: 'Query is too long (max 2000 characters)' });

    let result;
    let offlineFallback = false;
    try {
      const serviceUrl = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8010').replace(/\/+$/, '');
      const serviceToken = process.env.ML_SERVICE_TOKEN;
      if (!serviceToken) throw new Error('Python agent service authentication is not configured.');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 100_000);
      let response;
      try {
        response = await fetch(`${serviceUrl}/internal/v1/agents/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-ML-Service-Token': serviceToken },
          body: JSON.stringify({
            message: query,
            history: [],
            context: { userId: String(req.user._id), role: 'admin' }
          }),
          signal: controller.signal
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) throw new Error(`Python agent service returned ${response.status}.`);
      const pythonResult = await response.json();
      result = {
        ...pythonResult,
        trace: pythonResult.trace || [],
        reply: pythonResult.reply || 'The Python agent did not return a response.'
      };
    } catch (_error) {
      // Keep the legacy response contract usable when the optional LLM provider
      // is unavailable. This fallback is limited to recorded aggregates.
      offlineFallback = true;
      const q = query.toLowerCase();
      result = { agent: 'executive_fallback', trace: [] };
      if (q.includes('revenue') || q.includes('payment')) {
        const totals = await Payment.aggregate([
          { $match: { status: { $in: ['Completed', 'paid'] } } },
          { $group: { _id: '$type', total: { $sum: '$amount' }, transactions: { $sum: 1 } } },
          { $sort: { total: -1 } }
        ]);
        result.reply = totals.length
          ? 'Recorded completed payment totals by transaction category are shown below. These records do not attribute revenue to a route or calculate profit.'
          : 'No completed payment records are available for this analysis.';
        result.category = 'revenue';
        result.chartData = totals.length ? { type: 'bar', labels: totals.map(row => row._id || 'Uncategorized'), datasets: [{ label: 'Recorded payment total', data: totals.map(row => row.total) }] } : null;
      } else if (q.includes('destination') || q.includes('search')) {
        const rows = await ARIS.FlightSearch.aggregate([
          { $group: { _id: '$to', searches: { $sum: 1 } } }, { $sort: { searches: -1 } }, { $limit: 10 }
        ]);
        result.reply = rows.length
          ? 'These are historical search counts by destination, not a forecast of future demand.'
          : 'No destination search history is available; a demand forecast cannot be produced.';
        result.category = 'demand';
        result.chartData = rows.length ? { type: 'bar', labels: rows.map(row => row._id), datasets: [{ label: 'Recorded searches', data: rows.map(row => row.searches) }] } : null;
      } else {
        result.reply = 'This question needs a validated dataset or model that is not currently available.';
        result.category = 'insufficient_data';
        result.chartData = null;
      }
    }
    const categoryByAgent = {
      demand_agent: 'demand', pricing_agent: 'pricing', operations_agent: 'operations',
      fleet_route_agent: 'fleet', customer_insights_agent: 'customers', executive_agent: 'executive'
    };
    const category = result.category || categoryByAgent[result.agent] || 'insufficient_data';
    const responseText = result.reply;
    const chartData = result.chartData || null;
    const actions = [];

    // Observability must not delay the administrator's query response.
    void ARIS.InferenceLog.create({
      query: query.slice(0, 500),
      inputData: { source: 'aris_dashboard', agent: result.agent, userId: String(req.user._id) },
      prediction: { category, responseText, tools: result.trace, offlineFallback },
      latencyMs: Date.now() - startedAt
    }).catch(() => {});

    return res.json({ category, responseText, chartData, actions, agent: result.agent, toolTrace: result.trace, offlineFallback });
  } catch (error) {
    console.error('Executive analytics query error:', error);
    return res.status(500).json({ message: 'Server error processing executive query' });
  }
});

// These compatibility endpoints remain present but do not emit unsupported predictions.
const unavailablePrediction = (feature) => (_req, res) => res.status(409).json({
  status: 'insufficient_data',
  message: `${feature} is unavailable until validated source data and an evaluated model or documented business calculation are configured.`
});
router.post('/predict-demand', requireExecutiveAccess, unavailablePrediction('Demand forecasting'));
router.post('/predict-pricing', requireExecutiveAccess, unavailablePrediction('Predictive pricing'));
router.post('/recommend-routes', requireExecutiveAccess, unavailablePrediction('Route recommendations'));

// Model training is unavailable until a validated training pipeline and real labelled dataset exist.
router.post('/train-models', requireExecutiveAccess, async (_req, res) => {
  const sufficiency = await checkDataSufficiency();
  return res.status(409).json({
    status: 'not_trained',
    message: 'No validated ML training pipeline is configured. Existing ARIS calculations are not trained models.',
    sufficiency
  });
});

// Synthetic production seeding was removed; training data must come from verified platform events.
router.post('/seed-synthetic', requireExecutiveAccess, (_req, res) => res.status(410).json({
  status: 'disabled',
  message: 'Synthetic records cannot be used as operational or model training data.'
}));

module.exports = router;
