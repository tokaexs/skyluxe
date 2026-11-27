const Flight = require('../../models/Flight');
const Booking = require('../../models/Booking');
const reliabilityTool = require('./flightReliability')[0];
const { searchCommercialFlights } = require('../../lib/travelItinerarySearch');

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bounds = values => {
  const min = Math.min(...values); const max = Math.max(...values);
  return v => max === min ? 1 : 1 - (v - min) / (max - min);
};

module.exports = [{
  name: 'recommend_commercial_flights',
    description: 'Rank actual commercial Flight records for a route using listed fare, duration, and the signed-in user own past airline bookings. Unverified cabin seat counts are excluded from eligibility and ranking. Transparent deterministic heuristic only; not an ML prediction.',
  parameters: {
    required: ['origin', 'destination'],
    properties: {
      origin: { type: 'string', minLength: 2, maxLength: 80 },
      destination: { type: 'string', minLength: 2, maxLength: 80 },
      departureDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      cabin: { type: 'string', enum: ['economy', 'business', 'first'] },
      passengers: { type: 'integer', minimum: 1, maximum: 20 },
      budget: { type: 'number', minimum: 1 }
    }
  },
  async run({ origin, destination, departureDate, cabin = 'economy', passengers = 1, budget }, ctx) {
    const start = departureDate ? new Date(`${departureDate}T00:00:00.000Z`) : new Date();
    if (Number.isNaN(start.getTime())) return { flights: [], count: 0, note: 'Invalid departure date.' };
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    if (start < today) return { flights: [], count: 0, note: 'The requested date is in the past.' };
    const filter = {
      status: { $in: ['scheduled', 'delayed'] },
      'departure.time': { $gte: start },
      $and: [
        { $or: [{ 'departure.city': new RegExp(`^${esc(origin)}$`, 'i') }, { 'departure.airport': new RegExp(`^${esc(origin)}$`, 'i') }] },
        { $or: [{ 'arrival.city': new RegExp(`^${esc(destination)}$`, 'i') }, { 'arrival.airport': new RegExp(`^${esc(destination)}$`, 'i') }] }
      ]
    };
    if (departureDate) {
      const end = new Date(start); end.setUTCDate(end.getUTCDate() + 1);
      filter['departure.time'].$lt = end;
    }
    const candidates = await Flight.find(filter).populate('airline', 'airlineName name')
      .sort({ 'departure.time': 1 }).limit(60).lean();
    const eligible = candidates.filter(f => Number(f.price?.[cabin]) > 0 && Number(f.duration) > 0);
    if (!eligible.length) {
      const live = departureDate
        ? await searchCommercialFlights({ origin, destination, departureDate, cabin, passengers })
        : { status: 'date_required', source: 'Google Flights via SerpApi', count: 0, flights: [], unavailable: 'A departure date is required to search current commercial flight options.' };
      const operationalReliability = await reliabilityTool.run({ origin, destination });
      if (live.status !== 'results') {
        return {
          source: live.source || 'Google Flights via SerpApi', status: live.status,
          count: 0, flights: [], operationalReliability,
          note: live.unavailable || 'No current provider flight options were returned for this route and date.'
        };
      }
      const prices = live.flights.map(flight => Number(flight.price));
      const durations = live.flights.map(flight => Number(flight.durationMinutes || 0));
      const priceFit = bounds(prices); const durationFit = bounds(durations);
      const flights = live.flights.map(flight => {
        const fareScore = budget
          ? (flight.price <= budget ? 100 : Math.round(Math.max(0, budget / flight.price) * 100))
          : Math.round(priceFit(flight.price) * 100);
        const durationScore = Math.round(durationFit(flight.durationMinutes || 0) * 100);
        const fitScore = Math.round(fareScore * 0.6 + durationScore * 0.4);
        const firstLeg = flight.legs[0] || {};
        const lastLeg = flight.legs[flight.legs.length - 1] || {};
        return {
          flightNumber: flight.legs.map(leg => leg.flightNumber).filter(Boolean).join(' + '),
          airline: [...new Set(flight.legs.map(leg => leg.airline).filter(Boolean))].join(' / ') || 'Airline details unavailable',
          departure: { airport: firstLeg.departureCode, city: firstLeg.departureAirport, time: firstLeg.departureTime },
          arrival: { airport: lastLeg.arrivalCode, city: lastLeg.arrivalAirport, time: lastLeg.arrivalTime },
          fare: flight.price, currency: flight.currency, cabin,
          durationMinutes: flight.durationMinutes, stops: flight.stops,
          fitScore, scoreBreakdown: { fare: fareScore, duration: durationScore },
          reasons: [
            `Provider-listed fare: ${flight.currency} ${Number(flight.price).toLocaleString()}.`,
            `${flight.durationMinutes || 'Unknown'} minutes listed duration and ${flight.stops} stop(s).`
          ],
          source: flight.source
        };
      }).sort((a, b) => b.fitScore - a.fitScore || a.fare - b.fare).slice(0, 8);
      return {
        source: live.source, status: 'results', snapshot: true,
        scoring: 'Deterministic provider-snapshot heuristic: fare 60%, duration 40%; no verified seat, punctuality, or cancellation signal is available. Fit score is not a probability or model output.',
        operationalReliability,
        count: flights.length, flights,
        note: 'Search result snapshot; fares and availability can change and no booking has been made.'
      };
    }

    const bookings = ctx?.userId
      ? await Booking.find({ user: ctx.userId, type: 'commercial', status: { $in: ['Confirmed', 'Completed'] } })
        .populate({ path: 'flight', select: 'airline departure' }).sort({ createdAt: -1 }).limit(100).lean()
      : [];
    const airlineCounts = new Map(); const hourCounts = new Map();
    for (const b of bookings) {
      const flight = b.flight;
      const airline = String(flight?.airline || '');
      if (airline) airlineCounts.set(airline, (airlineCounts.get(airline) || 0) + 1);
      const hour = flight?.departure?.time ? new Date(flight.departure.time).getUTCHours() : null;
      if (hour !== null) hourCounts.set(hour, (hourCounts.get(hour) || 0) + 1);
    }
    const prices = eligible.map(f => Number(f.price[cabin]));
    const durations = eligible.map(f => Number(f.duration));
    const priceFit = bounds(prices); const durationFit = bounds(durations);
    const maxAirlineCount = Math.max(0, ...airlineCounts.values());
    const maxHourCount = Math.max(0, ...hourCounts.values());
    const ranked = eligible.map(f => {
      const airlineScore = maxAirlineCount ? (airlineCounts.get(String(f.airline?._id || f.airline)) || 0) / maxAirlineCount : 0.5;
      const hour = new Date(f.departure.time).getUTCHours();
      const timeScore = maxHourCount ? (hourCounts.get(hour) || 0) / maxHourCount : 0.5;
      const budgetScore = budget ? (Number(f.price[cabin]) <= budget ? 1 : Math.max(0, budget / Number(f.price[cabin]))) : priceFit(Number(f.price[cabin]));
      const components = {
        fare: Math.round(budgetScore * 100), duration: Math.round(durationFit(Number(f.duration)) * 100),
        personalHistory: Math.round((0.7 * airlineScore + 0.3 * timeScore) * 100)
      };
      const score = Math.round(components.fare * 0.5 + components.duration * 0.35 + components.personalHistory * 0.15);
      const reasons = [
        budget && Number(f.price[cabin]) <= budget ? 'Listed fare is within your stated budget.' : `Listed ${cabin} fare is $${Number(f.price[cabin]).toLocaleString('en-US')}.`,
        `${Number(f.duration)} minutes listed duration. Unverified seat counts were excluded from ranking.`,
        bookings.length ? (airlineScore > 0 ? 'Airline appears in your own completed/confirmed booking history.' : 'No past booking with this airline was found in your history.') : 'No eligible booking history was found; personal preference used a neutral score.'
      ];
      return {
        flightNumber: f.flightNumber,
        airline: f.airline?.airlineName || f.airline?.name || 'Airline details unavailable',
        departure: f.departure, arrival: f.arrival, status: f.status,
        fare: Number(f.price[cabin]), cabin,
        durationMinutes: Number(f.duration), fitScore: score, scoreBreakdown: components, reasons
      };
    }).sort((a, b) => b.fitScore - a.fitScore || a.fare - b.fare).slice(0, 8);
    const operationalReliability = await reliabilityTool.run({ origin, destination });
    return {
      source: 'SkyLuxe Flight records and caller-owned booking history',
      scoring: 'Deterministic heuristic: fare 50%, duration 35%, caller history 15%. Unverified seat counts are excluded. Fit score is not a probability or model output.',
      seatInventoryNote: 'Stored cabin seat counts are not verified and are excluded from ranking; confirm availability with the flight provider before booking.',
      operationalReliability,
      count: ranked.length, flights: ranked
    };
  }
}];
