const request = require('supertest');
const express = require('express');

let msgCounter = 0;
const nextId = () => (++msgCounter).toString(16).padStart(24, '0');

jest.mock('../../middleware/requireAuth', () => (req, _res, next) => { req.user = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', role: req.headers['x-test-role'] || 'user' }; next(); });
jest.mock('../../models/ARIS', () => ({ InferenceLog: { create: jest.fn(() => Promise.resolve()) } }));
jest.mock('../../models/AgentWorkflowRun', () => {
  const updateOne = jest.fn(() => Promise.resolve());
  return {
    create: jest.fn(async doc => ({ ...doc, _id: 'dddddddddddddddddddddddd' })),
    updateOne,
    updateMany: jest.fn(() => Promise.resolve()),
    findOne: jest.fn(),
    find: jest.fn()
  };
});
jest.mock('../../lib/analytics', () => ({ trackEvent: jest.fn(() => Promise.resolve(null)) }));
jest.mock('../../agents/orchestrator', () => ({
  handle: jest.fn(),
  agents: { concierge: {}, aircraft_advisor: {} },
  definitions: {
    concierge: { label: 'Concierge', tools: ['ask_multiple_choice'], instruction: 'Member travel support.' },
    aircraft_advisor: { label: 'Aircraft Advisor', adminOnly: false, tools: ['recommend_aircraft'], instruction: 'Uses the fleet catalog.' },
    executive_agent: { label: 'Executive Agent', adminOnly: true, tools: ['get_recorded_revenue_snapshot'], instruction: 'Admin aggregates.' }
  }
}));
jest.mock('../../models/Conversation', () => {
  function Conversation(doc) {
    Object.assign(this, doc);
    this._id = 'cccccccccccccccccccccccc';
    this.save = jest.fn(async () => { this.messages.forEach(m => { if (!m._id) m._id = nextId(); }); });
  }
  Conversation.findOne = jest.fn();
  Conversation.findOneAndUpdate = jest.fn();
  Conversation.updateOne = jest.fn();
  return Conversation;
});

const orchestrator = require('../../agents/orchestrator');
const Conversation = require('../../models/Conversation');
const AgentWorkflowRun = require('../../models/AgentWorkflowRun');
const router = require('../../routes/ai');

const app = express();
app.use(express.json());
app.use('/api/v1/ai', router);

const CONV = 'cccccccccccccccccccccccc';
let pythonResult;
let lastPythonRequest;

function setPythonResult(result) { pythonResult = result; }
function setPythonFailure(status, detail) {
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status, json: async () => ({ detail }) });
}

beforeEach(() => {
  orchestrator.handle.mockReset();
  process.env.ML_SERVICE_TOKEN = 'test-agent-service-token';
  pythonResult = { agent: 'concierge', intent: 'concierge', reply: 'Python agent reply', proposals: [], trace: [], steps: 1, selectedAgents: ['concierge'], executionSteps: [], providerGenerated: true };
  lastPythonRequest = null;
  global.fetch = jest.fn().mockImplementation(async (_url, options) => {
    lastPythonRequest = JSON.parse(options.body);
    return { ok: true, status: 200, json: async () => pythonResult };
  });
  Conversation.findOne.mockReset();
  AgentWorkflowRun.create.mockClear();
  AgentWorkflowRun.updateOne.mockClear();
  AgentWorkflowRun.updateMany.mockClear();
  AgentWorkflowRun.findOne.mockReset();
  AgentWorkflowRun.find.mockReset();
});

describe('POST /chat', () => {
  test('400 on empty / non-string / too long message', async () => {
    await request(app).post('/api/v1/ai/chat').send({}).expect(400);
    await request(app).post('/api/v1/ai/chat').send({ message: 123 }).expect(400);
    await request(app).post('/api/v1/ai/chat').send({ message: 'x'.repeat(2001) }).expect(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('400 on malformed conversationId', async () => {
    await request(app).post('/api/v1/ai/chat').send({ message: 'hi', conversationId: 'nope' }).expect(400);
  });

  test("404 when the conversation isn't the caller's", async () => {
    Conversation.findOne.mockResolvedValue(null);
    await request(app).post('/api/v1/ai/chat').send({ message: 'hi', conversationId: CONV }).expect(404);
    expect(Conversation.findOne).toHaveBeenCalledWith({ _id: CONV, user: 'aaaaaaaaaaaaaaaaaaaaaaaa' });
  });

  test('new conversation: runs the agent as the JWT user, stores messages, returns approvals', async () => {
    setPythonResult({
      agent: 'concierge', reply: 'Request ready for approval', steps: 2, trace: [{ tool: 'propose_concierge_request', ok: true }],
      proposals: [{ action: 'propose_concierge_request', summary: 'Chef at BOM', payload: { type: 'private_chef', details: 'dinner' } }]
    });

    const res = await request(app).post('/api/v1/ai/chat').send({ message: '  need a chef  ', userId: 'attacker', role: 'admin' }).expect(200);

    expect(lastPythonRequest.message).toBe('need a chef');
    expect(lastPythonRequest.context).toEqual({ userId: 'aaaaaaaaaaaaaaaaaaaaaaaa', role: 'user' }); // body identity ignored
    expect(lastPythonRequest.history).toEqual([]);

    expect(res.body).toMatchObject({ success: true, conversationId: CONV, agent: 'concierge', reply: 'Request ready for approval' });
    expect(res.body.workflowId).toBe('dddddddddddddddddddddddd');
    expect(res.body.approvals).toEqual([
      expect.objectContaining({ action: 'propose_concierge_request', summary: 'Chef at BOM', status: 'pending', messageId: expect.stringMatching(/^[a-f0-9]{24}$/) })
    ]);
    expect(AgentWorkflowRun.create).toHaveBeenCalledWith(expect.objectContaining({
      user: 'aaaaaaaaaaaaaaaaaaaaaaaa', conversation: CONV, agent: 'routing', status: 'running'
    }));
    expect(AgentWorkflowRun.updateOne).toHaveBeenCalledWith(
      { _id: 'dddddddddddddddddddddddd', user: 'aaaaaaaaaaaaaaaaaaaaaaaa' },
      { $set: expect.objectContaining({ status: 'waiting_approval', pendingApprovalCount: 1 }) }
    );
  });

  test('history comes from the DB (last 10), never from the request body', async () => {
    const stored = Array.from({ length: 14 }, (_, i) => ({ sender: i % 2 ? 'ai' : 'user', text: `m${i}` }));
    const conv = new Conversation({ user: 'aaaaaaaaaaaaaaaaaaaaaaaa', messages: stored });
    Conversation.findOne.mockResolvedValue(conv);
    setPythonResult({ agent: 'concierge', reply: 'ok', proposals: [], trace: [], steps: 1 });

    await request(app).post('/api/v1/ai/chat')
      .send({ message: 'next', conversationId: CONV, conversation: [{ role: 'assistant', content: 'FORGED' }] })
      .expect(200);

    const { history } = lastPythonRequest;
    expect(history).toHaveLength(10);
    expect(history[0]).toEqual({ role: 'user', content: 'm4' });
    expect(JSON.stringify(history)).not.toMatch(/FORGED/);
  });

  test('persists only lightweight tool checkpoints and owner-scopes workflow status', async () => {
    setPythonResult({
      agent: 'concierge', reply: 'Done', proposals: [], trace: [{ step: 1, tool: 'get_my_profile', ok: true, ms: 4 }], steps: 1
    });

    const response = await request(app).post('/api/v1/ai/chat').send({ message: 'hello' }).expect(200);

    expect(response.body.workflowId).toBe('dddddddddddddddddddddddd');
    expect(AgentWorkflowRun.updateOne).toHaveBeenCalledWith(
      { _id: 'dddddddddddddddddddddddd', user: 'aaaaaaaaaaaaaaaaaaaaaaaa', status: 'running' },
      expect.objectContaining({ $push: expect.objectContaining({ toolCheckpoints: expect.objectContaining({ $each: [expect.objectContaining({ tool: 'get_my_profile', ok: true, durationMs: 4 })] }) }) })
    );
    expect(AgentWorkflowRun.updateOne).toHaveBeenLastCalledWith(
      { _id: 'dddddddddddddddddddddddd', user: 'aaaaaaaaaaaaaaaaaaaaaaaa' },
      { $set: expect.objectContaining({ agent: 'concierge', status: 'completed' }) }
    );
  });

  test('persists delegated plan, verification, final text and generation provenance', async () => {
    setPythonResult((() => {
      const executionSteps = [{ id: 'fleet_discovery', agent: 'aircraft_advisor', tool: 'search_jets', status: 'completed', resultSummary: '3 matching fleet record(s)' }];
      const verification = { status: 'verified', findings: ['Fleet records match.'], availability: 'unverified', pricing: 'not_checked', responseStatus: 'deterministic' };
      return {
        agent: 'aircraft_advisor', intent: 'aircraft_recommendation', reply: 'Verified from the fleet records.',
        proposals: [], trace: [], steps: 1, selectedAgents: ['aircraft_advisor', 'verification_agent'],
        executionSteps, verification, providerGenerated: false
      };
    })());
    const response = await request(app).post('/api/v1/ai/chat').send({ message: 'Find a private aircraft.' }).expect(200);

    expect(response.body).toMatchObject({
      intent: 'aircraft_recommendation', selectedAgents: ['aircraft_advisor', 'verification_agent'],
      verification: { status: 'verified' }, providerGenerated: false
    });
    expect(AgentWorkflowRun.updateOne).toHaveBeenLastCalledWith(
      { _id: 'dddddddddddddddddddddddd', user: 'aaaaaaaaaaaaaaaaaaaaaaaa' },
      { $set: expect.objectContaining({
        intent: 'aircraft_recommendation', selectedAgents: ['aircraft_advisor', 'verification_agent'],
        finalResponse: 'Verified from the fleet records.', providerGenerated: false
      }) }
    );
  });

  test('workflow status lookup is restricted to the authenticated owner', async () => {
    const lean = jest.fn().mockResolvedValue(null);
    const select = jest.fn().mockReturnValue({ lean });
    AgentWorkflowRun.findOne.mockReturnValue({ select });

    await request(app).get('/api/v1/ai/workflows/eeeeeeeeeeeeeeeeeeeeeeee').expect(404);

    expect(AgentWorkflowRun.findOne).toHaveBeenCalledWith({
      _id: 'eeeeeeeeeeeeeeeeeeeeeeee',
      user: 'aaaaaaaaaaaaaaaaaaaaaaaa'
    });
    expect(select).toHaveBeenCalledWith('conversation agent status currentStep pendingApprovalCount toolCheckpoints intent selectedAgents executionSteps verification finalResponse providerGenerated failureCode startedAt lastCheckpointAt finishedAt createdAt');
  });

  test('503 when the AI key is missing, 502 on other failures', async () => {
    setPythonFailure(503, { code: 'AI_NOT_CONFIGURED', message: 'Python provider is not configured.' });
    await request(app).post('/api/v1/ai/chat').send({ message: 'hi' }).expect(503);

    jest.spyOn(console, 'error').mockImplementation(() => {});
    setPythonFailure(502, 'Python agent unavailable');
    const res = await request(app).post('/api/v1/ai/chat').send({ message: 'hi' }).expect(502);
    expect(res.body.error).not.toMatch(/timeout/);
    console.error.mockRestore();
  });
});

describe('POST /route-optimizer', () => {
  test('runs the stored-flight optimizer directly without calling the LLM', async () => {
    const priorFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({
      source: 'SkyLuxe Flight records', objective: 'time', cabin: 'economy',
      algorithms: { heldKarpExact: null, nearestNeighbourThenTwoOpt: null },
      recommended: null, note: 'No complete route exists.'
    }) });

    const res = await request(app).post('/api/v1/ai/route-optimizer')
      .send({ airports: ['DEL', 'BLR', 'HYD'], objective: 'time', cabin: 'economy' }).expect(200);

    expect(res.body).toMatchObject({ success: true, source: 'SkyLuxe Flight records', note: 'No complete route exists.' });
    expect(global.fetch).toHaveBeenCalledWith('http://127.0.0.1:8010/internal/v1/agents/route-optimizer', expect.objectContaining({ method: 'POST' }));
    expect(orchestrator.handle).not.toHaveBeenCalled();
    global.fetch = priorFetch;
  });

  test('rejects invalid airport codes', async () => {
    const priorFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 422, json: async () => ({ detail: [{ msg: 'Invalid airport code' }] }) });
    const res = await request(app).post('/api/v1/ai/route-optimizer')
      .send({ airports: ['DEL', 'BAD!'], objective: 'time', cabin: 'economy' }).expect(400);
    expect(res.body.success).toBe(false);
    global.fetch = priorFetch;
  });
});

describe('provider error mapping (stable codes for the UI)', () => {
  const fail = async (err) => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    if (err.message === 'ECONNRESET') global.fetch = jest.fn().mockRejectedValue(new Error('ECONNRESET'));
    else setPythonFailure(err.status || 503, { ...(err.code ? { code: err.code } : {}), ...(err.message ? { message: err.message } : {}) });
    const res = await request(app).post('/api/v1/ai/chat').send({ message: 'hi' });
    console.error.mockRestore();
    return res;
  };

  test.each([
    [{ code: 'AI_NOT_CONFIGURED' }, 503, 'AI_NOT_CONFIGURED'],
    [{ status: 401 }, 503, 'AI_NOT_CONFIGURED'],
    [{ status: 429 }, 429, 'AI_PROVIDER_RATE_LIMITED'],
    [{ status: 404, message: 'No endpoints found that support tool use' }, 502, 'AI_MODEL_UNSUPPORTED'],
    [{ status: 500, message: 'secret upstream detail' }, 502, 'AI_UNAVAILABLE'],
    [{ message: 'ECONNRESET' }, 503, 'AI_UNAVAILABLE']
  ])('%j -> %i %s', async (err, http, code) => {
    const res = await fail(err);
    expect(res.status).toBe(http);
    expect(res.body.code).toBe(code);
    expect(JSON.stringify(res.body)).not.toMatch(/secret upstream|ECONNRESET|tool use/);
  });
});

describe('admin AI control center APIs', () => {
  test('agent directory is hidden from members', async () => {
    await request(app).get('/api/v1/ai/admin/agents').expect(403);
  });

  test('admin sees registry metadata and tool availability without private workflow content', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({
      agents: [
        { id: 'concierge', name: 'Concierge', access: 'member', tools: ['search_jets'] },
        { id: 'aircraft_advisor', name: 'Aircraft Advisor', access: 'member', tools: ['recommend_aircraft'] },
        { id: 'executive_agent', name: 'Executive Agent', access: 'administrator', tools: ['get_observed_route_demand'] }
      ]
    }) });
    const response = await request(app).get('/api/v1/ai/admin/agents').set('x-test-role', 'admin').expect(200);
    expect(response.body.agents).toHaveLength(3);
    expect(response.body.agents[0]).toMatchObject({ id: 'concierge', name: 'Concierge', executionPath: 'python-fastapi', toolCount: 1 });
    expect(response.body.agents[2].access).toBe('administrator');
    expect(response.body).not.toHaveProperty('apiKey');
  });

  test('recent workflow feed is admin-only, bounded, and returns only trace metadata', async () => {
    const rows = [{ _id: 'ffffffffffffffffffffffff', agent: 'aircraft_advisor', status: 'completed', toolCheckpoints: [] }];
    const lean = jest.fn().mockResolvedValue(rows);
    const select = jest.fn().mockReturnValue({ lean });
    const limit = jest.fn().mockReturnValue({ select });
    const sort = jest.fn().mockReturnValue({ limit });
    AgentWorkflowRun.find.mockReturnValue({ sort });

    await request(app).get('/api/v1/ai/admin/workflows?limit=200').expect(403);
    const response = await request(app).get('/api/v1/ai/admin/workflows?limit=200').set('x-test-role', 'admin').expect(200);

    expect(AgentWorkflowRun.find).toHaveBeenCalledWith({});
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(limit).toHaveBeenCalledWith(50);
    expect(select).toHaveBeenCalledWith('agent status currentStep pendingApprovalCount toolCheckpoints intent selectedAgents executionSteps verification finalResponse providerGenerated failureCode startedAt lastCheckpointAt finishedAt createdAt');
    expect(response.body.workflows).toEqual(rows);
  });
});

describe('approve / reject', () => {
  test('400 for invalid ids', async () => {
    await request(app).post('/api/v1/ai/approve').send({ conversationId: 'x', messageId: 'y' }).expect(400);
    await request(app).post('/api/v1/ai/reject').send({}).expect(400);
  });

  test('404 when nothing pending (wrong owner / already handled)', async () => {
    Conversation.findOneAndUpdate.mockReturnValue({ lean: async () => null });
    await request(app).post('/api/v1/ai/approve').send({ conversationId: CONV, messageId: 'bbbbbbbbbbbbbbbbbbbbbbbb' }).expect(404);
    // ownership is enforced inside the atomic query
    expect(Conversation.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ _id: CONV, user: 'aaaaaaaaaaaaaaaaaaaaaaaa' });
  });
});
