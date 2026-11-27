const CharterRequest = require('../../models/CharterRequest');

module.exports = [{
  name: 'check_jet_request_conflicts',
  description: 'Check for a pending or confirmed charter request for this jet on the requested date. No conflict does not prove live aircraft availability.',
  parameters: {
    required: ['jetId', 'date'],
    properties: {
      jetId: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
      date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }
    }
  },
  async run({ jetId, date }) {
    const count = await CharterRequest.countDocuments({
      jetId, 'departure.date': date, status: { $in: ['pending', 'confirmed'] }
    });
    return {
      knownRequestConflicts: count,
      note: count
        ? 'A known pending or confirmed request exists; operations must review it.'
        : 'No matching request was found. This does not confirm operational availability.'
    };
  }
}];
