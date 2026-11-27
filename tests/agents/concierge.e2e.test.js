/**
 * End-to-end dry run of the Concierge with a scripted LLM and mocked models:
 *   "Charter a jet for 8 from BOM to DXB" -> search_jets -> propose_charter_request
 *   -> nothing is written -> user approves -> CharterRequest is created as the JWT user.
 */
const JET_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const USER_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const futureDate = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);

jest.mock('../../models/PrivateJet', () => ({ find: jest.fn(), findById: jest.fn() }));
jest.mock('../../models/CharterRequest', () => ({ create: jest.fn(), find: jest.fn() }));
jest.mock('../../models/ConciergeRequest', () => ({ create: jest.fn(), find: jest.fn() }));
jest.mock('../../models/User', () => ({ findById: jest.fn() }));
jest.mock('../../lib/analytics', () => ({ trackEvent: jest.fn(async () => {}) }));

const PrivateJet = require('../../models/PrivateJet');
const CharterRequest = require('../../models/CharterRequest');
const ConciergeRequest = require('../../models/ConciergeRequest');
const User = require('../../models/User');
const registry = require('../../agents/registry');
const { createConciergeAgent } = require('../../agents/customer/concierge');
const { resolveApproval } = require('../../agents/core/approvals');

const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const scripted = (script) => { const reqs = []; return { reqs, chat: async (r) => { reqs.push(r); return script.shift(); } }; };
const ctx = { userId: USER_ID, role: 'user' };

const g700 = { _id: JET_ID, name: 'Gulfstream G700', type: 'Ultra Long Range', capacity: 19, range: 7500, speed: 900, hourlyRate: 9500, amenities: ['Wi-Fi'] };

const chain = (value) => ({ sort: () => ({ limit: () => ({ lean: async () => value }) }) });

beforeEach(() => {
  jest.clearAllMocks();
  User.findById.mockImplementation(() => ({
    select: () => ({ lean: async () => ({ _id: USER_ID, firstName: 'Exs', membership: 'gold', preferences: {} }) })
  }));
  PrivateJet.find.mockReturnValue(chain([g700]));
  PrivateJet.findById.mockReturnValue({ lean: async () => g700 });
});

const charterArgs = (over = {}) => ({
  jetId: JET_ID, passengers: 8,
  departure: { city: 'Mumbai', airport: 'bom', date: futureDate, time: '09:30' },
  arrival: { city: 'Dubai', airport: 'DXB' },
  ...over
});

test('search -> propose (no side effects) -> approve (creates request as JWT user)', async () => {
  const llm = scripted([
    { role: 'assistant', content: null, tool_calls: [call('1', 'search_jets', { passengers: 8 })] },
    { role: 'assistant', content: null, tool_calls: [call('2', 'propose_charter_request', charterArgs())] },
    { role: 'assistant', content: 'I have prepared a request for the G700. Please approve it in the app.' }
  ]);
  const agent = createConciergeAgent({ registry, llm });

  const out = await agent.run({ message: 'charter a jet for 8 from BOM to DXB', ctx });

  // search used real DB filter
  expect(PrivateJet.find).toHaveBeenCalledWith({ capacity: { $gte: 8 } });
  // system prompt carries today's date and the profile, but not secrets
  expect(llm.reqs[0].messages[0].content).toContain(new Date().toISOString().slice(0, 10));
  expect(llm.reqs[0].messages[0].content).toContain('"membership":"gold"');

  // the proposal exists, nothing was written
  expect(out.proposals).toHaveLength(1);
  expect(out.proposals[0].summary).toMatch(/Gulfstream G700 for 8 pax, BOM -> DXB/);
  expect(CharterRequest.create).not.toHaveBeenCalled();

  // approve
  CharterRequest.create.mockResolvedValue({ _id: 'req1' });
  const msg = { _id: 'm1', widgetData: { action: out.proposals[0].action, payload: out.proposals[0].payload, status: 'pending' } };
  const store = { claim: async () => msg, finish: jest.fn() };
  const res = await resolveApproval({ store, registry, conversationId: 'c', messageId: 'm1', decision: 'approve', ctx });

  expect(res.ok).toBe(true);
  expect(CharterRequest.create).toHaveBeenCalledWith(expect.objectContaining({
    user: USER_ID,
    jetId: JET_ID,
    passengers: 8,
    departure: { city: 'Mumbai', airport: 'BOM', date: futureDate, time: '09:30' },
    arrival: { city: 'Dubai', airport: 'DXB', date: futureDate, time: 'TBC' },
    paymentMethod: 'to_be_selected',
    status: 'pending'
  }));
  expect(store.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved' }));
});

describe('propose_charter_request business rules (errors are fed back to the model)', () => {
  const run = async (args) => {
    const allowed = registry.resolve(['propose_charter_request'], 'user');
    return registry.execute('propose_charter_request', JSON.stringify(args), ctx, allowed);
  };

  test('too many passengers for the jet', async () => {
    const r = await run(charterArgs({ passengers: 25 }));
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/seats 19, not 25/);
  });

  test('date in the past', async () => {
    const r = await run(charterArgs({ departure: { city: 'Mumbai', airport: 'BOM', date: '2020-01-01', time: '09:30' } }));
    expect(r.content).toMatch(/in the past/);
  });

  test('impossible date (Feb 30) and bad time format', async () => {
    expect((await run(charterArgs({ departure: { city: 'M', airport: 'BOM', date: `${new Date().getUTCFullYear() + 1}-02-30`, time: '09:30' } }))).content).toMatch(/not a valid date/);
    expect((await run(charterArgs({ departure: { city: 'M', airport: 'BOM', date: futureDate, time: '9am' } }))).content).toMatch(/invalid format/);
  });

  test('unknown jet id', async () => {
    PrivateJet.findById.mockReturnValue({ lean: async () => null });
    expect((await run(charterArgs())).content).toMatch(/does not exist/);
  });

  test('malformed jet id never reaches the DB', async () => {
    const r = await run(charterArgs({ jetId: '{"$ne":null}' }));
    expect(r.ok).toBe(false);
    expect(PrivateJet.findById).not.toHaveBeenCalled();
  });
});

test('search_jets escapes regex input (no regex injection)', async () => {
  const allowed = registry.resolve(['search_jets'], 'user');
  await registry.execute('search_jets', JSON.stringify({ type: '.*(a+)+$', amenities: ['wi-fi'] }), ctx, allowed);
  const filter = PrivateJet.find.mock.calls[0][0];
  expect(filter.type.$regex).toBe('\\.\\*\\(a\\+\\)\\+\\$');
});

test('concierge request executor creates a Pending request for the JWT user', async () => {
  ConciergeRequest.create.mockResolvedValue({ _id: 'cr1' });
  const tool = registry.get('propose_concierge_request');
  const out = await tool.executor({ type: 'private_chef', details: 'Dinner for 6 at BOM FBO' }, ctx);
  expect(ConciergeRequest.create).toHaveBeenCalledWith({ user: USER_ID, type: 'private_chef', details: 'Dinner for 6 at BOM FBO', status: 'Pending' });
  expect(out.requestId).toBe('cr1');
});

test('propose_concierge_request rejects types outside the allow-list', async () => {
  const allowed = registry.resolve(['propose_concierge_request'], 'user');
  const r = await registry.execute('propose_concierge_request', JSON.stringify({ type: 'wire_money', details: 'send funds' }), ctx, allowed);
  expect(r.ok).toBe(false);
});
