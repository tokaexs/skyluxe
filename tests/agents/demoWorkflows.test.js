const JET_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const USER_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const jet = { _id: JET_ID, name: 'Gulfstream G700', type: 'Ultra Long Range', capacity: 19, range: 7500, speed: 900, hourlyRate: 9500, amenities: ['Wi-Fi'] };

jest.mock('../../models/PrivateJet', () => ({ find: jest.fn(), findById: jest.fn() }));
jest.mock('../../models/CharterRequest', () => ({ countDocuments: jest.fn(), create: jest.fn() }));
jest.mock('../../lib/analytics', () => ({ trackEvent: jest.fn(async () => {}) }));
jest.mock('../../agents/core/llm', () => ({ chat: jest.fn(async () => { throw Object.assign(new Error('provider missing'), { code: 'AI_NOT_CONFIGURED' }); }) }));

const PrivateJet = require('../../models/PrivateJet');
const CharterRequest = require('../../models/CharterRequest');
const orchestrator = require('../../agents/orchestrator');
const llm = require('../../agents/core/llm');
const registry = require('../../agents/registry');

const context = { userId: USER_ID, role: 'user' };
const makeQuery = data => {
  const query = {
    sort: jest.fn(() => query), limit: jest.fn(() => query), select: jest.fn(() => query),
    lean: jest.fn(async () => data)
  };
  return query;
};

beforeEach(() => {
  jest.clearAllMocks();
  llm.chat.mockRejectedValue(Object.assign(new Error('provider missing'), { code: 'AI_NOT_CONFIGURED' }));
  PrivateJet.find.mockImplementation(filter => makeQuery(filter?._id ? [jet] : [jet]));
  PrivateJet.findById.mockReturnValue({ lean: async () => jet });
  CharterRequest.countDocuments.mockResolvedValue(0);
});

test('pricing role exposes only the member charter basis to members and retains admin snapshot gating', () => {
  expect(registry.resolve(['get_pricing_and_capacity_snapshot', 'get_charter_pricing_basis'], 'user').map(tool => tool.name))
    .toEqual(['get_charter_pricing_basis']);
  expect(registry.resolve(['get_pricing_and_capacity_snapshot', 'get_charter_pricing_basis'], 'admin').map(tool => tool.name))
    .toEqual(['get_pricing_and_capacity_snapshot', 'get_charter_pricing_basis']);
});

test('aircraft demo delegates discovery, recommendation, then independent fleet verification', async () => {
  const events = [];
  const checkpoints = [];
  const result = await orchestrator.handle({
    message: 'I need a private aircraft from Delhi to Mumbai for six passengers.',
    ctx: context,
    onCheckpoint: async event => checkpoints.push(event),
    onWorkflowEvent: async event => events.push(event)
  });
  expect(result.intent).toBe('aircraft_recommendation');
  expect(result.selectedAgents).toEqual(['aircraft_advisor', 'verification_agent']);
  expect(result.executionSteps.map(step => step.tool)).toEqual(['search_jets', 'recommend_aircraft', 'verify_aircraft_evidence']);
  expect(result.executionSteps.map(step => step.status)).toEqual(['completed', 'completed', 'completed']);
  expect(result.verification.status).toBe('verified');
  expect(result.providerGenerated).toBe(false);
  expect(result.reply).toContain('Gulfstream G700');
  expect(result.reply).toContain('availability and a confirmed charter price are not verified');
  expect(checkpoints.map(item => item.tool)).toEqual(['search_jets', 'recommend_aircraft']);
  expect(PrivateJet.find).toHaveBeenCalledWith({ capacity: { $gte: 6 } });
  expect(events.some(event => event.type === 'verification' && event.verification.status === 'verified')).toBe(true);
});

test('charter quote demo reads real fleet pricing context and asks for the missing schedule before approval', async () => {
  const result = await orchestrator.handle({
    message: 'Prepare a charter quote from Delhi to Dubai for eight passengers.',
    ctx: context
  });

  expect(result.intent).toBe('charter_quote');
  expect(result.selectedAgents).toEqual(['aircraft_advisor', 'pricing_agent', 'verification_agent']);
  expect(result.executionSteps.map(step => step.tool)).toEqual(['search_jets', 'recommend_aircraft', 'get_charter_pricing_basis', 'verify_aircraft_evidence']);
  expect(result.verification.status).toBe('partially_verified');
  expect(result.verification.pricing).toBe('listed_rate_verified_total_unavailable');
  expect(result.reply).toContain('stored rate $9,500 per hour');
  expect(result.reply).toContain('cannot calculate a total quote');
  expect(result.interaction.question).toMatch(/departure date and preferred departure time/);
  expect(result.proposals).toHaveLength(0);
  expect(CharterRequest.create).not.toHaveBeenCalled();
});

test('charter request becomes an approval proposal only after date/time and verification', async () => {
  const futureDate = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10);
  const result = await orchestrator.handle({
    message: `Prepare a charter quote from Delhi to Dubai for eight passengers on ${futureDate} at 09:30.`,
    ctx: context
  });

  expect(CharterRequest.create).not.toHaveBeenCalled();
  expect(result.proposals).toHaveLength(1);
  expect(result.proposals[0].action).toBe('propose_charter_request');
  expect(result.proposals[0].payload).toMatchObject({
    jetId: JET_ID, passengers: 8,
    departure: { city: 'Delhi', airport: 'DEL', date: futureDate, time: '09:30' },
    arrival: { city: 'Dubai', airport: 'DXB' }
  });
  expect(result.selectedAgents).toEqual(['aircraft_advisor', 'pricing_agent', 'verification_agent', 'concierge']);
  expect(result.executionSteps.at(-1).status).toBe('waiting_approval');
});

test('provider response is retained only after it passes evidence and availability checks', async () => {
  llm.chat.mockResolvedValueOnce({ content: 'I recommend the Gulfstream G700 for six passengers. It has a listed capacity of 19, range of 7,500 nm, and hourly rate of $9,500. The ranking is a heuristic, not a probability; operational availability is unverified and this is not a confirmed price.' });
  const result = await orchestrator.handle({
    message: 'I need a private aircraft from Delhi to Mumbai for six passengers.',
    ctx: context
  });
  expect(result.providerGenerated).toBe(true);
  expect(result.verification.responseStatus).toBe('verified');
  expect(result.reply).toContain('I recommend the Gulfstream G700');
});

test('rejects provider text with unsupported numbers or affirmative availability claims', async () => {
  const { verifyGeneratedText } = require('../../agents/core/demoWorkflows');
  const verification = { verifiedAircraft: [{ name: 'Gulfstream G700', capacity: 19, rangeNm: 7500, listedHourlyRateUsd: 9500 }] };
  const request = { passengers: 6, origin: { code: 'DEL' }, destination: { code: 'BOM' } };
  expect(verifyGeneratedText('Gulfstream G700 carries 8 passengers and is available.', 'aircraft_recommendation', request, verification)).toBe(false);
});
