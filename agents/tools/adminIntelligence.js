const ARIS = require('../../models/ARIS');
const Flight = require('../../models/Flight');
const Booking = require('../../models/Booking');
const Payment = require('../../models/Payment');
const User = require('../../models/User');
const CharterRequest = require('../../models/CharterRequest');
const PrivateJet = require('../../models/PrivateJet');
const AnalyticsEvent = require('../../models/AnalyticsEvent');
const Fleet = require('../../models/Fleet');

const ADMIN = ['admin'];

module.exports = [
  {
    name: 'get_observed_route_demand', roles: ADMIN,
    description: 'Return historical route search counts from recorded FlightSearch rows. This is descriptive demand only, not a forecast; legacy data provenance may be unverified.',
    parameters: { properties: { days: { type: 'integer', minimum: 1, maximum: 365 } } },
    async run({ days = 90 }) {
      const since = new Date(Date.now() - days * 86400000);
      const rows = await ARIS.FlightSearch.aggregate([
        { $match: { timestamp: { $gte: since } } },
        { $group: { _id: { from: '$from', to: '$to' }, searches: { $sum: 1 }, lastSearchAt: { $max: '$timestamp' } } },
        { $sort: { searches: -1 } }, { $limit: 30 }
      ]);
      return { source: 'ARIS.FlightSearch', windowDays: days, type: 'historical_counts_not_forecast', provenanceNote: 'Legacy search records may lack explicit consent/provenance eligibility.', routes: rows.map(r => ({ from: r._id.from, to: r._id.to, searches: r.searches, lastSearchAt: r.lastSearchAt })) };
    }
  },
  {
    name: 'get_pricing_and_capacity_snapshot', roles: ADMIN,
    description: 'Show stored upcoming commercial flight fares and cabin seat counts grouped by route. Do not infer load factor or recommend a new price.',
    parameters: { properties: {} },
    async run() {
      const rows = await Flight.find({ 'departure.time': { $gte: new Date() }, status: { $in: ['scheduled', 'delayed'] } })
        .select('flightNumber departure arrival price availableSeats status').sort({ 'departure.time': 1 }).limit(300).lean();
      return {
        source: 'Flight records', recordCount: rows.length,
        routeSnapshots: rows.slice(0, 100).map(f => ({
          flightNumber: f.flightNumber, route: `${f.departure.airport}-${f.arrival.airport}`,
          departureAt: f.departure.time, listedPrice: f.price, availableSeats: f.availableSeats, status: f.status
        })),
        note: 'Stored prices and seat counts only. Aircraft capacity, price history, elasticity, and a qualified pricing model are unavailable; no price-change recommendation is generated.'
      };
    }
  },
  {
    name: 'get_observed_flight_operations', roles: ADMIN,
    description: 'Summarize current Flight.status records and return recorded delayed/cancelled flights. Does not predict disruptions.',
    parameters: { properties: {} },
    async run() {
      const [statusCounts, disrupted] = await Promise.all([
        Flight.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
        Flight.find({ status: { $in: ['delayed', 'cancelled'] }, 'departure.time': { $gte: new Date() } })
          .select('flightNumber departure arrival status').sort({ 'departure.time': 1 }).limit(100).lean()
      ]);
      return { source: 'Flight records', statusCounts: statusCounts.map(x => ({ status: x._id, count: x.count })), upcomingDisruptions: disrupted, note: 'This is current stored status, not a live provider feed or risk forecast.' };
    }
  },
  {
    name: 'get_fleet_request_activity', roles: ADMIN,
    description: 'Report fleet records and charter request counts by jet and status. Does not infer utilization, booked hours, empty legs, or profitability.',
    parameters: { properties: {} },
    async run() {
      const [jets, counts] = await Promise.all([
        PrivateJet.find().select('name type capacity range hourlyRate').limit(100).lean(),
        CharterRequest.aggregate([
          { $group: { _id: { jetId: '$jetId', status: '$status' }, requests: { $sum: 1 } } },
          { $sort: { requests: -1 } }
        ])
      ]);
      const grouped = new Map();
      for (const row of counts) {
        const id = String(row._id.jetId);
        if (!grouped.has(id)) grouped.set(id, {});
        grouped.get(id)[row._id.status] = row.requests;
      }
      return {
        source: 'PrivateJet and CharterRequest records',
        fleet: jets.map(j => ({ id: String(j._id), name: j.name, type: j.type, capacity: j.capacity, rangeNm: j.range, hourlyRateUsd: j.hourlyRate, requestCounts: grouped.get(String(j._id)) || {} })),
        note: 'Request counts are not aircraft utilization or proof of confirmed availability. CharterRequest records do not contain verified charter revenue or hours.'
      };
    }
  },
  {
    name: 'get_aggregate_customer_snapshot', roles: ADMIN,
    description: 'Return aggregate account counts and membership tier counts only. Never returns customer-level records or predicted churn, CLV, or propensity.',
    parameters: { properties: {} },
    async run() {
      const [totalAccounts, tiers, bookingStatus] = await Promise.all([
        User.countDocuments(),
        User.aggregate([{ $group: { _id: '$membership', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
        Booking.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }, { $sort: { count: -1 } }])
      ]);
      return { source: 'User and Booking aggregate records', totalAccounts, membershipCounts: tiers.map(x => ({ tier: x._id || 'none', count: x.count })), bookingStatusCounts: bookingStatus.map(x => ({ status: x._id, count: x.count })), note: 'Recorded aggregate counts only; historical provenance and training eligibility are not established.' };
    }
  },
  {
    name: 'get_recorded_revenue_snapshot', roles: ADMIN,
    description: 'Aggregate completed payments by category and currency. Does not attribute profit or route revenue.',
    parameters: { properties: {} },
    async run() {
      const rows = await Payment.aggregate([
        { $match: { status: 'Completed' } },
        { $group: { _id: { type: '$type', currency: '$currency' }, total: { $sum: '$amount' }, transactions: { $sum: 1 } } },
        { $sort: { total: -1 } }
      ]);
      return { source: 'Completed Payment records', totals: rows.map(x => ({ category: x._id.type, currency: x._id.currency || 'USD', total: x.total, transactions: x.transactions })), note: 'Payment totals are recorded revenue totals; fees, operating costs, and route attribution are not available.' };
    }
  },
  {
    name: 'evaluate_aircraft_recommendation_feedback', roles: ADMIN,
    description: 'Compute descriptive NDCG@5 and hit-rate@5 from explicit-consent, training-eligible aircraft recommendation selections, against the saved recommendation order and cheapest-first fleet baseline. Returns insufficient_data when no qualified sessions exist.',
    parameters: { properties: { days: { type: 'integer', minimum: 1, maximum: 730 } } },
    async run({ days = 365 }) {
      const since = new Date(Date.now() - days * 86400000);
      const events = await AnalyticsEvent.find({
        eventType: { $in: ['aircraft_recommendation_generated', 'aircraft_recommendation_selected'] },
        trainingEligible: true, 'consent.analytics': true, userId: { $exists: true }, timestamp: { $gte: since }
      }).select('eventType eventProperties userId timestamp').sort({ timestamp: 1 }).limit(20000).lean();
      const generated = new Map();
      for (const event of events) {
        const props = event.eventProperties || {};
        if (event.eventType === 'aircraft_recommendation_generated' && props.recommendationId && Array.isArray(props.aircraftIds)) {
          generated.set(`${event.userId}:${props.recommendationId}`, props.aircraftIds.map(String));
        }
      }
      const selections = events.filter(event => event.eventType === 'aircraft_recommendation_selected' && event.eventProperties?.recommendationId && event.eventProperties?.selectedAircraftId);
      const pairs = selections.map(event => {
        const props = event.eventProperties;
        return { candidates: generated.get(`${event.userId}:${props.recommendationId}`) || [], selected: String(props.selectedAircraftId) };
      }).filter(row => row.candidates.length > 0);
      if (!pairs.length) return {
        status: 'insufficient_data', qualifiedSelectionSessions: 0,
        note: 'No matching generated/selected recommendation sessions with explicit analytics consent and training eligibility were found. No performance metric is reported.'
      };
      const fleet = await Fleet.find({ _id: { $in: [...new Set(pairs.flatMap(p => p.candidates))] } }).select('hourlyRate').lean();
      const priceById = new Map(fleet.map(f => [String(f._id), Number(f.hourlyRate)]));
      let ndcgSum = 0; let hit = 0; let baselineNdcg = 0; let baselineHit = 0; let scored = 0;
      for (const pair of pairs) {
        const rank = pair.candidates.indexOf(pair.selected);
        const rankedCandidates = pair.candidates.filter(id => priceById.has(id));
        const baseRanked = [...rankedCandidates].sort((a, b) => priceById.get(a) - priceById.get(b));
        const baselineRank = baseRanked.indexOf(pair.selected);
        if (rank >= 0) { scored++; if (rank < 5) hit++; if (rank < 5) ndcgSum += 1 / Math.log2(rank + 2); }
        if (baselineRank >= 0) { if (baselineRank < 5) baselineHit++; if (baselineRank < 5) baselineNdcg += 1 / Math.log2(baselineRank + 2); }
      }
      return {
        status: scored ? 'descriptive_evaluation' : 'insufficient_data',
        qualifiedSelectionSessions: pairs.length, scoredSessions: scored, windowDays: days,
        heuristic: scored ? { ndcgAt5: ndcgSum / scored, hitRateAt5: hit / scored } : null,
        cheapestFirstBaseline: scored ? { ndcgAt5: baselineNdcg / scored, hitRateAt5: baselineHit / scored } : null,
        note: 'Single-selection implicit feedback is a weak relevance label. These descriptive metrics do not establish model performance or justify deploying a learned ranker.'
      };
    }
  }
];
