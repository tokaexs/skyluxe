const Flight = require('../../models/Flight');
const Booking = require('../../models/Booking');
const { searchCommercialFlights } = require('../../lib/travelItinerarySearch');

const safeFlight = (f) => ({
  id: String(f._id), flightNumber: f.flightNumber,
  airline: f.airline?.airlineName || f.airline?.name || 'Airline details unavailable',
  departure: { airport: f.departure.airport, city: f.departure.city, time: f.departure.time },
  arrival: { airport: f.arrival.airport, city: f.arrival.city, time: f.arrival.time },
  durationMinutes: f.duration, prices: f.price, seatInventoryStatus: 'unverified', status: f.status
});

module.exports = [
  {
    name: 'search_commercial_flights',
    description: 'Search configured Google Flights via SerpApi for a dated commercial flight snapshot. Falls back to stored SkyLuxe schedules when the provider is unavailable; never claims that stored seats or fares are live-confirmed.',
    parameters: {
      required: ['origin', 'destination'],
      properties: {
        origin: { type: 'string', minLength: 2, maxLength: 80 },
        destination: { type: 'string', minLength: 2, maxLength: 80 },
        departureDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        cabin: { type: 'string', enum: ['economy', 'business', 'first'] },
        passengers: { type: 'integer', minimum: 1, maximum: 20 }
      }
    },
    async run({ origin, destination, departureDate, cabin = 'economy', passengers = 1 }) {
      const live = departureDate
        ? await searchCommercialFlights({ origin, destination, departureDate, cabin, passengers })
        : { status: 'date_required', unavailable: 'Choose a departure date to search current provider options.' };
      if (live.status === 'results' || live.status === 'no_results') {
        return {
          ...live,
          note: live.status === 'results'
            ? 'Fare and itinerary snapshot from Google Flights via SerpApi. It is not a booking or guaranteed availability.'
            : live.unavailable
        };
      }
      if (departureDate) {
        const requested = new Date(`${departureDate}T00:00:00.000Z`);
        if (Number.isNaN(requested.getTime())) return { source: 'SkyLuxe Flight records', count: 0, flights: [], note: 'Invalid departure date.' };
        const today = new Date(); today.setUTCHours(0, 0, 0, 0);
        if (requested < today) return { source: 'SkyLuxe Flight records', count: 0, flights: [], note: 'The requested date is in the past. Ask the member to choose a future date.' };
      }
      const filter = {
        status: { $in: ['scheduled', 'delayed'] },
        'departure.time': { $gte: new Date(departureDate ? `${departureDate}T00:00:00.000Z` : Date.now()) },
        $and: [
          { $or: [{ 'departure.city': new RegExp(`^${escapeRegex(origin)}$`, 'i') }, { 'departure.airport': new RegExp(`^${escapeRegex(origin)}$`, 'i') }] },
          { $or: [{ 'arrival.city': new RegExp(`^${escapeRegex(destination)}$`, 'i') }, { 'arrival.airport': new RegExp(`^${escapeRegex(destination)}$`, 'i') }] }
        ]
      };
      if (departureDate) {
        const end = new Date(`${departureDate}T00:00:00.000Z`); end.setUTCDate(end.getUTCDate() + 1);
        filter['departure.time'].$lt = end;
      }
      const rows = await Flight.find(filter).populate('airline', 'airlineName name').sort({ [`price.${cabin}`]: 1 }).limit(12).lean();
      const flights = rows.map(safeFlight);
      return {
        source: 'SkyLuxe Flight records', status: flights.length ? 'stored_schedule' : live.status,
        count: flights.length, flights,
        liveSearchUnavailable: live.unavailable,
        note: flights.length
          ? 'These are stored schedule snapshots, not live availability. Cabin seat counts are unverified.'
          : live.unavailable || 'No stored schedule matched the requested route and date. A date is required for external flight search.'
      };
    }
  },
  {
    name: 'get_my_booking_history',
    description: 'Read the signed-in member\'s own recent commercial booking history for preference context. Never returns passenger names, documents, or contact details.',
    parameters: { properties: {} },
    async run(_args, ctx) {
      if (!ctx?.userId) return { count: 0, bookings: [], note: 'A signed-in member context is required to read booking history.' };
      const rows = await Booking.find({ user: ctx.userId, type: 'commercial' }).sort({ createdAt: -1 }).limit(20)
        .populate({ path: 'flight', select: 'flightNumber airline departure arrival duration', populate: { path: 'airline', select: 'airlineName name' } })
        .lean();
      return { count: rows.length, bookings: rows.map(b => ({
        status: b.status, cabin: b.class, totalPrice: b.totalPrice, createdAt: b.createdAt,
        flight: b.flight ? safeFlight({ ...b.flight, price: {}, availableSeats: {} }) : null
      })) };
    }
  }
];

function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
