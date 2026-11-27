const User = require('../../models/User');
const Flight = require('../../models/Flight');
const Booking = require('../../models/Booking');
const Coupon = require('../../models/Coupon');
const Invoice = require('../../models/Invoice');
const Refund = require('../../models/Refund');
const PLANS = require('../../lib/membershipPlans');

const safeFlight = (flight) => flight ? {
  id: String(flight._id), flightNumber: flight.flightNumber,
  airline: flight.airline?.airlineName || flight.airline?.name || undefined,
  departure: flight.departure, arrival: flight.arrival,
  durationMinutes: flight.duration, prices: flight.price,
  availableSeats: flight.availableSeats, status: flight.status
} : null;

module.exports = [
  {
    name: 'get_membership_options',
    description: 'Read current membership benefits and compare the signed-in member tier with the next listed plan. Do not predict upgrade probability.',
    parameters: { properties: {} },
    async run(_args, ctx) {
      const user = await User.findById(ctx.userId).select('membership points wallet.balance').lean();
      if (!user) return { error: 'Member profile not found' };
      const current = String(user.membership || 'none').toLowerCase().replace(' ', '_');
      const index = PLANS.findIndex(plan => plan.id === current);
      const next = PLANS[index + 1] || null;
      return {
        currentTier: user.membership || 'none', points: user.points || 0,
        nextPlan: next ? { id: next.id, name: next.name, price: next.price, benefits: next.benefits } : null,
        walletBalance: user.wallet?.balance || 0,
        plans: PLANS.map(({ id, name, price, benefits }) => ({ id, name, price, benefits }))
      };
    }
  },
  {
    name: 'get_my_rewards_options',
    description: 'Read the signed-in member SkyCoins balance, unredeemed catalog coupons and their point requirements. Offers have no normalized cash value unless the catalog states it.',
    parameters: { properties: {} },
    async run(_args, ctx) {
      const [user, coupons] = await Promise.all([
        User.findById(ctx.userId).select('coins couponsRedeemed').lean(),
        Coupon.find().select('brand offer pointsRequired').sort({ pointsRequired: 1 }).limit(50).lean()
      ]);
      if (!user) return { error: 'Member profile not found' };
      const redeemed = new Set((user.couponsRedeemed || []).map(String));
      return {
        skyCoins: user.coins || 0,
        availableOffers: coupons.filter(c => !redeemed.has(String(c._id))).map(c => ({
          brand: c.brand, offer: c.offer, pointsRequired: c.pointsRequired,
          canRedeem: (user.coins || 0) >= c.pointsRequired
        }))
      };
    }
  },
  {
    name: 'get_my_passport_summary',
    description: 'Read the signed-in member passport stamps, countries visited, favorites and achievements.',
    parameters: { properties: {} },
    async run(_args, ctx) {
      const user = await User.findById(ctx.userId).select('passportStats achievements').lean();
      if (!user) return { error: 'Member profile not found' };
      return {
        countriesVisited: user.passportStats?.countriesVisited || [],
        favoriteDestinations: user.passportStats?.favoriteDestinations || [],
        stamps: (user.passportStats?.stamps || []).map(({ title, country, date }) => ({ title, country, date })),
        achievements: user.achievements || []
      };
    }
  },
  {
    name: 'get_my_security_summary',
    description: 'Summarize only the signed-in member security log. Never returns raw IPs or user-agent strings and never changes authentication state.',
    parameters: { properties: {} },
    async run(_args, ctx) {
      const user = await User.findById(ctx.userId).select('securityLogs').lean();
      if (!user) return { error: 'Member profile not found' };
      const logs = (user.securityLogs || []).slice(-50);
      const since = Date.now() - 24 * 60 * 60 * 1000;
      const recent = logs.filter(log => new Date(log.timestamp).getTime() >= since);
      const devices = new Set(logs.map(log => `${log.ip || ''}|${log.userAgent || ''}`).filter(x => x !== '|'));
      return {
        recordedEvents: logs.length,
        eventsInLast24Hours: recent.length,
        distinctDeviceSignaturesInHistory: devices.size,
        latestEventAt: logs.at(-1)?.timestamp || null,
        note: 'This is a summary of recorded logs, not a security risk score. Contact support if you do not recognize activity.'
      };
    }
  },
  {
    name: 'get_my_seat_inventory',
    description: 'Return cabin-level available seat counts for a commercial flight. SkyLuxe has no seat map, seat positions, or adjacency data, so never assign a specific seat.',
    parameters: { required: ['flightId'], properties: { flightId: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' } } },
    async run({ flightId }) {
      const flight = await Flight.findById(flightId).select('flightNumber departure arrival availableSeats').lean();
      if (!flight) return { error: 'Flight not found' };
      return { flightNumber: flight.flightNumber, departure: flight.departure, arrival: flight.arrival, cabinAvailability: flight.availableSeats, seatMapAvailable: false };
    }
  },
  {
    name: 'get_supported_destinations',
    description: 'List destinations that appear in future scheduled SkyLuxe Flight records, optionally from an airport. This is not a complete destination guide or external availability feed.',
    parameters: { properties: { origin: { type: 'string', maxLength: 4 } } },
    async run({ origin }) {
      const match = { status: 'scheduled', 'departure.time': { $gte: new Date() } };
      if (origin) match['departure.airport'] = origin.toUpperCase();
      return Flight.aggregate([
        { $match: match },
        { $group: { _id: { airport: '$arrival.airport', city: '$arrival.city' }, listedFlights: { $sum: 1 } } },
        { $sort: { listedFlights: -1 } }, { $limit: 20 },
        { $project: { _id: 0, airport: '$_id.airport', city: '$_id.city', listedFlights: 1 } }
      ]);
    }
  },
  {
    name: 'get_my_disruptions',
    description: 'Check the signed-in member own upcoming bookings for recorded delayed/cancelled flight status and return same-route later scheduled alternatives. No rebooking is performed.',
    parameters: { properties: {} },
    async run(_args, ctx) {
      const bookings = await Booking.find({ user: ctx.userId, status: { $in: ['Confirmed', 'Pending'] }, flight: { $ne: null } })
        .populate({ path: 'flight', match: { departure: { $exists: true } }, populate: { path: 'airline', select: 'airlineName name' } }).lean();
      const disrupted = bookings.filter(b => b.flight && ['delayed', 'cancelled'].includes(b.flight.status) && new Date(b.flight.departure.time) >= new Date());
      const results = await Promise.all(disrupted.slice(0, 5).map(async b => {
        const f = b.flight;
        const cabin = ['economy', 'business', 'first'].includes(b.class) ? b.class : 'economy';
        const alternatives = await Flight.find({
          'departure.airport': f.departure.airport,
          'arrival.airport': f.arrival.airport,
          'departure.time': { $gt: f.departure.time }, status: 'scheduled',
          [`availableSeats.${cabin}`]: { $gte: Math.max(1, b.passengers?.length || 1) }
        }).populate('airline', 'airlineName name').sort({ 'departure.time': 1 }).limit(3).lean();
        return {
          bookingId: String(b._id), bookingReference: b.bookingReference,
          status: f.status, disruptedFlight: safeFlight(f),
          possibleAlternatives: alternatives.map(safeFlight),
          note: 'Alternatives are listed database records only. They are not held, live-confirmed, or rebooked.'
        };
      }));
      return { count: results.length, disruptions: results };
    }
  },
  {
    name: 'get_my_invoices_and_refunds',
    description: 'List the signed-in member own recent invoice totals and refund statuses. No payment credentials are returned.',
    parameters: { properties: {} },
    async run(_args, ctx) {
      const [invoices, refunds] = await Promise.all([
        Invoice.find({ user: ctx.userId }).sort({ createdAt: -1 }).limit(10).select('invoiceNumber items taxAmount totalAmount createdAt').lean(),
        Refund.find({ user: ctx.userId }).sort({ createdAt: -1 }).limit(10).select('amount reason status createdAt').lean()
      ]);
      return { invoices, refunds };
    }
  },
  {
    name: 'get_cancellation_policy',
    description: 'Explain only the cancellation rules implemented by the current SkyLuxe booking endpoint. Returns the source file and flags any missing details.',
    parameters: { required: ['bookingType', 'membership'], properties: {
      bookingType: { type: 'string', enum: ['commercial', 'private'] },
      membership: { type: 'string', enum: ['none', 'silver', 'gold', 'platinum', 'executive', 'black elite', 'black_elite'] }
    } },
    async run({ bookingType, membership }) {
      const tier = membership.toLowerCase();
      const black = tier === 'black elite' || tier === 'black_elite';
      const fee = bookingType === 'commercial'
        ? (black ? 0 : tier === 'executive' ? 50 : 100)
        : (black ? 0 : tier === 'executive' ? 250 : 500);
      return {
        source: 'routes/bookings.js cancellation handler',
        rule: 'Refundable only when cancellation is at least 24 hours before departure.',
        cancellationFeeWhenRefundable: fee,
        currency: 'USD',
        note: 'Within 24 hours the current endpoint treats the booking as non-refundable. Verify the current booking record and operational terms before making a final promise.'
      };
    }
  }
];
