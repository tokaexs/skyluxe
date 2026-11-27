/**
 * Orchestrator: picks which agent answers.
 *
 * Today: one agent (concierge). Next steps plug in here without touching
 * routes/ai.js:
 *   - customer role  -> concierge | recommendation   (intent classifier)
 *   - admin/executive -> ARIS Executive agent
 */
const llm = require('./core/llm');
const registry = require('./registry');
const { createConciergeAgent } = require('./customer/concierge');

const agents = {
  concierge: createConciergeAgent({ registry, llm })
};

function route(/* message, ctx */) {
  return 'concierge';
}

async function handle({ message, history, ctx }) {
  const agentName = route(message, ctx);
  const result = await agents[agentName].run({ message, history, ctx });
  return { agent: agentName, ...result };
}

module.exports = { handle, route, agents };
