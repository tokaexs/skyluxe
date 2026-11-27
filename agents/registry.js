/** Singleton registry with every tool registered. Agents reference tools by name. */
const { ToolRegistry } = require('./core/toolRegistry');

const registry = new ToolRegistry();
[
  ...require('./tools/jets'),
  ...require('./tools/user'),
  ...require('./tools/concierge'),
  ...require('./tools/charter'),
  ...require('./tools/charterPricing'),
  ...require('./tools/flights'),
  ...require('./tools/availability'),
  ...require('./tools/recommendations'),
  ...require('./tools/flightReliability'),
  ...require('./tools/routing'),
  ...require('./tools/customerIntelligence'),
  ...require('./tools/adminIntelligence'),
  ...require('./tools/aircraftAdvisor'),
  ...require('./tools/knowledge')
].forEach(t => registry.register(t));

module.exports = registry;
