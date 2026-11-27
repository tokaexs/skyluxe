const PrivateJet = require('../../models/PrivateJet');
const CharterRequest = require('../../models/CharterRequest');
const { trackEvent } = require('../../lib/analytics');
const { userError } = require('../core/errors');

const DATE = '^\\d{4}-\\d{2}-\\d{2}$';
const TIME = '^([01]\\d|2[0-3]):[0-5]\\d$';
const IATA = '^[A-Za-z]{3}$';

const assertFutureDate = (d) => {
  const parsed = new Date(`${d}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== d) {
    throw userError('That is not a valid date');
  }
  if (d < new Date().toISOString().slice(0, 10)) throw userError('The departure date is in the past');
};

/** Shared by propose (early feedback to the model) and executor (authoritative). */
async function loadAndCheck({ jetId, passengers, departure }) {
  assertFutureDate(departure.date);
  const jet = await PrivateJet.findById(jetId).lean();
  if (!jet) throw userError('That jet does not exist in the fleet');
  if (passengers > jet.capacity) throw userError(`${jet.name} seats ${jet.capacity}, not ${passengers}`);
  return jet;
}

module.exports = [
  {
    name: 'propose_charter_request',
    kind: 'proposal',
    description:
      'Prepare a private jet charter REQUEST for the member to approve. Use a jet id returned by search_jets. ' +
      'Does NOT book or charge anything. Payment is completed separately by the member. ' +
      'Dates are YYYY-MM-DD, times 24h HH:MM, airports are 3-letter IATA codes.',
    parameters: {
      required: ['jetId', 'passengers', 'departure', 'arrival'],
      properties: {
        jetId: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
        passengers: { type: 'integer', minimum: 1, maximum: 60 },
        departure: {
          type: 'object',
          required: ['city', 'airport', 'date', 'time'],
          properties: {
            city: { type: 'string', maxLength: 60 },
            airport: { type: 'string', pattern: IATA },
            date: { type: 'string', pattern: DATE },
            time: { type: 'string', pattern: TIME }
          }
        },
        arrival: {
          type: 'object',
          required: ['city', 'airport'],
          properties: {
            city: { type: 'string', maxLength: 60 },
            airport: { type: 'string', pattern: IATA }
          }
        },
        specialRequests: { type: 'string', maxLength: 500 }
      }
    },
    async run(args) {
      const jet = await loadAndCheck(args);
      const { departure: d, arrival: a, passengers } = args;
      return {
        summary: `Charter request: ${jet.name} for ${passengers} pax, ${d.airport.toUpperCase()} -> ${a.airport.toUpperCase()}, ${d.date} ${d.time}`,
        payload: args
      };
    },
    async executor(args, ctx) {
      const jet = await loadAndCheck(args);
      const { departure: d, arrival: a } = args;

      const request = await CharterRequest.create({
        user: ctx.userId,
        jetId: jet._id,
        departure: { city: d.city, airport: d.airport.toUpperCase(), date: d.date, time: d.time },
        // The model cannot know flight time; operations confirms the real arrival slot.
        arrival: { city: a.city, airport: a.airport.toUpperCase(), date: d.date, time: 'TBC' },
        passengers: args.passengers,
        specialRequests: args.specialRequests,
        paymentMethod: 'to_be_selected',
        status: 'pending'
      });

      await trackEvent({ user: { _id: ctx.userId }, headers: {}, socket: {} }, 'charter_request', { jetId: String(jet._id), source: 'ai_concierge' });
      return {
        requestId: String(request._id),
        message: 'Charter request submitted. Our team will confirm timings, and payment is completed separately.'
      };
    }
  }
];
