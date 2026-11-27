const Flight = require('../../models/Flight');

// The Flight schema has no source/provenance field, and the project data audit
// has not verified that stored flight outcomes are genuine. Keep this closed
// until a reviewed source-verification contract is added.
const FLIGHT_OUTCOME_PROVENANCE_VERIFIED = false;
const MINIMUM_OUTCOMES_FOR_RATE = 30;
const HISTORY_DAYS = 365;

function summarizeOutcomes(rows, { provenanceVerified = FLIGHT_OUTCOME_PROVENANCE_VERIFIED } = {}) {
  const completed = rows.filter(row => row.status === 'completed').length;
  const cancelled = rows.filter(row => row.status === 'cancelled').length;
  const observed = completed + cancelled;
  const estimable = provenanceVerified && observed >= MINIMUM_OUTCOMES_FOR_RATE;
  return {
    observedFlights: observed,
    completed,
    cancelled,
    historyDays: HISTORY_DAYS,
    minimumOutcomesForRate: MINIMUM_OUTCOMES_FOR_RATE,
    provenanceVerified,
    observedCancellationRate: estimable ? Number((cancelled / observed).toFixed(4)) : null,
    status: estimable ? 'historical_rate_available' : provenanceVerified ? 'insufficient_history' : 'unverified_provenance'
  };
}

module.exports = [{
  name: 'get_commercial_flight_reliability',
  description: 'Audit historical completed/cancelled SkyLuxe Flight records for a route. Provides a cancellation rate only when outcome provenance is verified and at least 30 completed/cancelled outcomes exist; otherwise explicitly reports why a probability cannot be estimated.',
  parameters: {
    required: ['origin', 'destination'],
    properties: {
      origin: { type: 'string', minLength: 2, maxLength: 80 },
      destination: { type: 'string', minLength: 2, maxLength: 80 },
    }
  },
  async run({ origin, destination }) {
    const now = new Date();
    const from = new Date(now.getTime() - HISTORY_DAYS * 24 * 60 * 60 * 1000);
    const exact = value => new RegExp(`^${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    const match = {
      'departure.time': { $gte: from, $lt: now },
      status: { $in: ['completed', 'cancelled'] },
      $and: [
        { $or: [{ 'departure.city': exact(origin) }, { 'departure.airport': exact(origin) }] },
        { $or: [{ 'arrival.city': exact(destination) }, { 'arrival.airport': exact(destination) }] }
      ]
    };
    const rows = await Flight.find(match).populate('airline', 'airlineName name').limit(2000).lean();
    const outcomes = summarizeOutcomes(rows);
    return {
      source: 'SkyLuxe Flight records',
      scope: { origin, destination, periodDays: HISTORY_DAYS },
      ...outcomes,
      observedCancellationPercent: outcomes.observedCancellationRate === null
        ? null
        : Number((outcomes.observedCancellationRate * 100).toFixed(1)),
      reliabilityAssessment: outcomes.status === 'historical_rate_available'
        ? 'Historical observed rate only. It is not a guarantee or a prediction for an individual flight.'
        : outcomes.status === 'insufficient_history'
          ? `Only ${outcomes.observedFlights} eligible outcomes were found; at least ${MINIMUM_OUTCOMES_FOR_RATE} are required.`
          : 'Cancellation chances are unavailable because the stored flight records do not have verified outcome provenance. Current scheduled/delayed status is not enough to estimate reliability.'
    };
  }
}];

module.exports.summarizeOutcomes = summarizeOutcomes;
module.exports.minimumOutcomesForRate = MINIMUM_OUTCOMES_FOR_RATE;
