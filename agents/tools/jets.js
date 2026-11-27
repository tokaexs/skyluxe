const PrivateJet = require('../../models/PrivateJet');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = [
  {
    name: 'search_jets',
    description:
      'Search Skyluxe private jets in the fleet database by capacity, max hourly rate (USD), jet type and amenities. ' +
      'Returns real fleet records. This shows fleet specs only, NOT live availability for a date.',
    parameters: {
      properties: {
        passengers: { type: 'integer', minimum: 1, maximum: 60, description: 'Minimum seats needed' },
        maxHourlyRate: { type: 'number', minimum: 1, description: 'Maximum hourly rate in USD' },
        type: { type: 'string', maxLength: 40, description: 'e.g. light, midsize, heavy, ultra long range' },
        amenities: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 40 } }
      }
    },
    async run({ passengers, maxHourlyRate, type, amenities }) {
      const filter = {};
      if (passengers) filter.capacity = { $gte: passengers };
      if (maxHourlyRate) filter.hourlyRate = { $lte: maxHourlyRate };
      if (type) filter.type = { $regex: escapeRegex(type), $options: 'i' };
      if (amenities?.length) {
        filter.amenities = { $all: amenities.map(a => new RegExp(escapeRegex(a), 'i')) };
      }

      const jets = await PrivateJet.find(filter).sort({ capacity: 1, hourlyRate: 1 }).limit(8).lean();

      return {
        count: jets.length,
        jets: jets.map(j => ({
          id: String(j._id),
          name: j.name,
          type: j.type,
          capacity: j.capacity,
          rangeNm: j.range,
          speed: j.speed,
          hourlyRateUsd: j.hourlyRate,
          amenities: j.amenities
        }))
      };
    }
  }
];
