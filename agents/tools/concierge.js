const User = require('../../models/User');
const ConciergeRequest = require('../../models/ConciergeRequest');
const { trackEvent } = require('../../lib/analytics');
const { userError } = require('../core/errors');

const TYPES = [
  'travel_planning', 'hotel_accommodation', 'dining_entertainment', 'ground_transport',
  'airport_assistance', 'private_chef', 'private_security', 'helicopter_transfer'
];

module.exports = [
  {
    name: 'ask_multiple_choice',
    kind: 'interaction',
    description: 'Ask exactly one concise multiple-choice question when a travel-planning detail is missing. Give 2 to 6 choices; include Other when appropriate. Use instead of listing questions.',
    parameters: {
      required: ['question', 'options'],
      properties: {
        question: { type: 'string', minLength: 3, maxLength: 180 },
        options: { type: 'array', maxItems: 6, items: { type: 'string', minLength: 1, maxLength: 80 } }
      }
    },
    async run({ question, options }) {
      if (options.length < 2) throw Object.assign(new Error('Provide at least two choices'), { isValidation: true });
      return { question, options: [...new Set(options)] };
    }
  },
  {
    name: 'propose_concierge_request',
    kind: 'proposal',
    description:
      'Prepare a concierge service request (chef, ground transport, helicopter, hotel...) for the member to approve. ' +
      'Does NOT submit it. The member must tap Approve in the app.',
    parameters: {
      required: ['type', 'details'],
      properties: {
        type: { type: 'string', enum: TYPES },
        details: { type: 'string', minLength: 5, maxLength: 1000, description: 'What, when, where, how many people, special needs' }
      }
    },
    async run({ type, details }) {
      return {
        summary: `Concierge request: ${type.replace(/_/g, ' ')} - ${details}`,
        payload: { type, details }
      };
    },
    async executor({ type, details }, ctx) {
      const user = await User.findById(ctx.userId).select('_id').lean();
      if (!user) throw userError('Account not found');

      const request = await ConciergeRequest.create({ user: user._id, type, details, status: 'Pending' });
      await trackEvent({ user: { _id: ctx.userId }, headers: {}, socket: {} }, 'concierge_request', { type, source: 'ai_concierge' });
      return { requestId: String(request._id), message: 'Your concierge request has been submitted.' };
    }
  }
];
