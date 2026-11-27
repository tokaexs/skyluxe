const express = require('express');
const { randomUUID } = require('crypto');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const Fleet = require('../models/Fleet');
const optionalAuth = require('../middleware/optionalAuth');
const requireAuth = require('../middleware/requireAuth');
const { trackEvent } = require('../lib/analytics');


const parseRangeNm = (value) => {
  const match = String(value || '').replace(/,/g, '').match(/[0-9]+(?:\.[0-9]+)?/);
  return match ? Number(match[0]) : 0;
};

const slugify = (value) => String(value || '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '');

const parseDistanceKm = (value) => {
  const source = String(value || '').replace(/,/g, '').trim();
  const match = source.match(/([0-9]+(?:\.[0-9]+)?)\s*(nm|nmi|km)?/i);
  if (!match) return null;
  const distance = Number(match[1]);
  const unit = (match[2] || '').toLowerCase();
  if (unit === 'nm' || unit === 'nmi') return distance * 1.852;
  if (unit === 'km') return distance;
  return null;
};

const parseSpeedKmh = (value) => {
  const source = String(value || '').replace(/,/g, '').trim();
  const machValue = source.match(/mach\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (machValue) return Number(machValue[1]) * 1225.044; // Nominal standard-atmosphere reference, not an operational cruise-speed claim.
  const match = source.match(/([0-9]+(?:\.[0-9]+)?)\s*(mach|km\/h|kph|knots?|kt)?/i);
  if (!match) return null;
  const speed = Number(match[1]);
  const unit = (match[2] || '').toLowerCase();
  if (unit === 'mach') return speed * 1225.044; // Nominal standard-atmosphere reference, not an operational cruise-speed claim.
  if (unit === 'km/h' || unit === 'kph') return speed;
  if (unit === 'knot' || unit === 'knots' || unit === 'kt') return speed * 1.852;
  return null;
};

const scoreJet = (jet, profile) => {
  const capacity = Number(jet.capacity) || 0;
  const rangeNm = parseRangeNm(jet.range);
  const rate = Number(jet.hourlyRate) || 0;
  const details = `${jet.classType || ''} ${jet.description || ''} ${(jet.amenities || []).join(' ')}`.toLowerCase();

  const capacityScore = capacity >= profile.passengers
    ? Math.max(55, 100 - Math.max(0, capacity - profile.passengers) * 2)
    : Math.max(0, 100 - (profile.passengers - capacity) * 12);
  const rangeScore = rangeNm >= profile.minimumRange
    ? Math.max(60, 100 - Math.max(0, rangeNm - profile.minimumRange) / 150)
    : 0;

  let budgetScore = 55;
  if (profile.budget === 'standard') budgetScore = rate <= 9000 ? 100 : Math.max(0, 100 - (rate - 9000) / 100);
  if (profile.budget === 'premium') budgetScore = rate >= 10000 && rate <= 15000 ? 100 : Math.max(0, 100 - Math.min(Math.abs(rate - 10000), Math.abs(rate - 15000)) / 100);
  if (profile.budget === 'vip') budgetScore = rate >= 16000 ? 100 : Math.max(0, 100 - (16000 - rate) / 100);

  const purposeTerms = {
    corp: ['conference', 'wifi', 'connectivity', 'meeting', 'business'],
    leisure: ['bed', 'suite', 'galley', 'lounge', 'cabin'],
    diplomatic: ['security', 'privacy', 'vip', 'executive']
  }[profile.purpose] || [];
  const purposeHits = purposeTerms.filter((term) => details.includes(term)).length;
  const purposeScore = purposeTerms.length ? Math.min(100, 55 + purposeHits * 15) : 60;

  const matchScore = Math.round(
    capacityScore * 0.30 + rangeScore * 0.35 +
    budgetScore * 0.20 + purposeScore * 0.15
  );

  const reasons = [
    capacity >= profile.passengers
      ? `Capacity accommodates the selected passenger group (${capacity} seats).`
      : `Capacity is below the selected passenger group (${capacity} seats).`,
    rangeNm >= profile.minimumRange
      ? `Listed range of ${jet.range} meets the selected distance band.`
      : `Listed range of ${jet.range} is below the selected distance band.`,
    `Listed hourly rate: $${rate.toLocaleString('en-US')}/hr.`
  ];
  if (purposeHits) reasons.push(`Amenities or description contain ${purposeHits} relevant ${profile.purpose} feature keyword(s).`);

  return { matchScore, reasons, capacityScore, rangeScore, budgetScore, purposeScore };
};

// Get all fleet private jets
router.get('/', async (req, res) => {
  try {
    const jets = await Fleet.find();
    res.json(jets);
  } catch (error) {
    console.error('Fetch jets error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});


// Explainable rules-based matching over the live Fleet collection.
router.post('/recommend', optionalAuth, async (req, res) => {
  try {
    const { passengers, range, budget, purpose } = req.body || {};
    const profile = {
      passengers: Number(passengers),
      minimumRange: range === 'long' ? 5000 : range === 'mid' ? 2000 : 0,
      budget: String(budget || ''),
      purpose: String(purpose || '')
    };

    if (!Number.isFinite(profile.passengers) || profile.passengers < 1 || profile.passengers > 100) {
      return res.status(400).json({ message: 'A valid passenger count is required.' });
    }
    if (!['short', 'mid', 'long'].includes(range)) {
      return res.status(400).json({ message: 'A valid range selection is required.' });
    }
    if (!['standard', 'premium', 'vip'].includes(profile.budget)) {
      return res.status(400).json({ message: 'A valid hourly budget selection is required.' });
    }
    if (!['corp', 'leisure', 'diplomatic'].includes(profile.purpose)) {
      return res.status(400).json({ message: 'A valid trip purpose is required.' });
    }

    const fleet = await Fleet.find().lean();
    const recommendations = fleet.map((jet) => {
      const score = scoreJet(jet, profile);
      return {
        id: String(jet._id),
        slug: slugify(jet.model),
        name: jet.model,
        class: jet.classType,
        passengers: Number(jet.capacity) || 0,
        range: jet.range,
        rangeNm: parseRangeNm(jet.range),
        speed: jet.speed,
        hourlyRate: Number(jet.hourlyRate) || 0,
        description: jet.description,
        img: jet.imageUrl,
        amenities: jet.amenities || [],
        matchScore: score.matchScore,
        reasons: score.reasons,
        scoreBreakdown: {
          capacity: Math.round(score.capacityScore),
          range: Math.round(score.rangeScore),
          budget: Math.round(score.budgetScore),
          purpose: Math.round(score.purposeScore)
        }
      };
    })
    .filter((jet) => jet.passengers >= profile.passengers && jet.rangeNm >= profile.minimumRange)
    .sort((a, b) => b.matchScore - a.matchScore || a.hourlyRate - b.hourlyRate);

    const recommendationId = randomUUID();
    await trackEvent(req, 'aircraft_recommendation_generated', {
      recommendationId,
      aircraftIds: recommendations.map((jet) => jet.id),
      passengers: profile.passengers,
      range,
      budget: profile.budget,
      purpose: profile.purpose
    }, { eventId: recommendationId, source: 'aircraft_advisor' });

    return res.json({
      recommendationId,
      profile,
      scoringMethod: 'Weighted compatibility score: capacity 30%, range 35%, budget 20%, purpose 15%. This is a heuristic fit score, not a probability or ML prediction.',
      count: recommendations.length,
      recommendations
    });
  } catch (error) {
    console.error('Jet recommendation error:', error);
    return res.status(500).json({ message: 'Unable to generate fleet recommendations.' });
  }
});

// Experimental AETHER prediction for one current Fleet record. The browser sends
// only a Fleet ID; specifications are reloaded from MongoDB before inference.
router.post('/suitability/predict', requireAuth, rateLimit({ windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false }), async (req, res) => {
  const body = req.body || {};
  const passengers = Number(body.passengers);
  const requiredRangeKm = Number(body.requiredRangeKm);
  const budget = body.maxHourlyBudgetUsd === undefined || body.maxHourlyBudgetUsd === null || body.maxHourlyBudgetUsd === '' ? null : Number(body.maxHourlyBudgetUsd);
  if (typeof body.aircraftId !== 'string' || !/^[a-f\d]{24}$/i.test(body.aircraftId)
    || !Number.isInteger(passengers) || passengers < 1 || passengers > 100
    || !Number.isFinite(requiredRangeKm) || requiredRangeKm <= 0 || requiredRangeKm > 30000
    || budget !== null && (!Number.isFinite(budget) || budget <= 0 || budget > 1000000)
    || body.missionType !== undefined && !['corporate', 'leisure', 'diplomatic'].includes(body.missionType)
    || body.requestedCategory !== undefined && (typeof body.requestedCategory !== 'string' || body.requestedCategory.length > 80)) {
    return res.status(400).json({ message: 'Provide a valid aircraft, passenger count, route range, and optional hourly budget.' });
  }

  try {
    const aircraft = await Fleet.findById(body.aircraftId).lean();
    if (!aircraft) return res.status(404).json({ message: 'That aircraft is no longer in the SkyLuxe fleet.' });

    const serviceUrl = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8010').replace(/\/+$/, '');
    const serviceToken = process.env.ML_SERVICE_TOKEN;
    if (!serviceToken) return res.status(503).json({ message: 'Experimental suitability predictions are not configured.' });

    const upstream = await fetch(`${serviceUrl}/internal/v1/models/aircraft-suitability/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ML-Service-Token': serviceToken },
      body: JSON.stringify({
        request: {
          passengers,
          required_range_km: requiredRangeKm,
          max_hourly_budget_usd: budget,
          requested_category: body.requestedCategory || null,
          mission_type: body.missionType || null
        },
        aircraft: {
          capacity: aircraft.capacity !== undefined && aircraft.capacity !== null && Number.isFinite(Number(aircraft.capacity)) ? Number(aircraft.capacity) : null,
          range_km: parseDistanceKm(aircraft.range),
          speed_kmh: parseSpeedKmh(aircraft.speed),
          hourly_rate_usd: Number.isFinite(Number(aircraft.hourlyRate)) && Number(aircraft.hourlyRate) > 0 ? Number(aircraft.hourlyRate) : null,
          category: aircraft.classType || null
        }
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000)
    });
    const result = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      return res.status(upstream.status === 422 ? 400 : upstream.status).json({
        message: upstream.status === 503
          ? 'The experimental model is not available right now.'
          : result?.detail || 'The experimental model could not evaluate this aircraft.'
      });
    }
    return res.json({ aircraftId: String(aircraft._id), aircraftName: aircraft.model, ...result });
  } catch (_error) {
    return res.status(503).json({ message: 'The experimental model is temporarily unavailable. Your baseline recommendations are unchanged.' });
  }
});

module.exports = router;
