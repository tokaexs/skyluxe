const express = require('express');
const router = express.Router();
const Fleet = require('../models/Fleet');


const parseRangeNm = (value) => {
  const match = String(value || '').replace(/,/g, '').match(/[0-9]+(?:\.[0-9]+)?/);
  return match ? Number(match[0]) : 0;
};

const slugify = (value) => String(value || '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '');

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
router.post('/recommend', async (req, res) => {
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

    return res.json({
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

module.exports = router;
