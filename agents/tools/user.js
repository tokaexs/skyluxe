const ConciergeRequest = require('../../models/ConciergeRequest');
const CharterRequest = require('../../models/CharterRequest');
const personalization = require('../shared/personalization');

module.exports = [
  {
    name: 'get_my_profile',
    description: 'Get the signed-in member\'s tier, points, travel history summary and saved preferences.',
    parameters: { properties: {} },
    async run(_args, ctx) {
      return (await personalization.getContext(ctx.userId)) || { error: 'Profile not found' };
    }
  },
  {
    name: 'list_my_requests',
    description: 'List the signed-in member\'s most recent concierge and charter requests with their status.',
    parameters: { properties: {} },
    async run(_args, ctx) {
      const [concierge, charters] = await Promise.all([
        ConciergeRequest.find({ user: ctx.userId }).sort({ createdAt: -1 }).limit(5).lean(),
        CharterRequest.find({ user: ctx.userId }).sort({ createdAt: -1 }).limit(5).lean()
      ]);
      return {
        concierge: concierge.map(r => ({ id: String(r._id), type: r.type, details: r.details, status: r.status, createdAt: r.createdAt })),
        charters: charters.map(r => ({
          id: String(r._id),
          route: `${r.departure?.airport}-${r.arrival?.airport}`,
          date: r.departure?.date,
          passengers: r.passengers,
          status: r.status
        }))
      };
    }
  }
];
