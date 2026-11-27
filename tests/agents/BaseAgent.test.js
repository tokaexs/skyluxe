const { BaseAgent, FALLBACK_REPLY } = require('../../agents/core/BaseAgent');
const { ToolRegistry } = require('../../agents/core/toolRegistry');

const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
const toolMsg = (...calls) => ({ role: 'assistant', content: null, tool_calls: calls });
const textMsg = (content) => ({ role: 'assistant', content });

/** Scripted LLM: returns queued messages and records every request. */
const fakeLLM = (script) => {
  const requests = [];
  return {
    requests,
    chat: jest.fn(async (req) => {
      requests.push(JSON.parse(JSON.stringify(req)));
      if (!script.length) throw new Error('script exhausted');
      return script.shift();
    })
  };
};

const setup = (script, { maxSteps = 5, roles } = {}) => {
  const registry = new ToolRegistry()
    .register({
      name: 'search_jets', description: 'd', roles,
      parameters: { properties: { passengers: { type: 'integer', minimum: 1 } } },
      run: jest.fn(async ({ passengers }) => ({ count: 1, jets: [{ name: 'G700', capacity: passengers + 1 }] }))
    })
    .register({
      name: 'propose_concierge_request', kind: 'proposal', description: 'd',
      parameters: { properties: {} },
      run: async () => ({ summary: 'Chef at BOM', payload: { type: 'private_chef', details: 'x' } }),
      executor: jest.fn()
    });
  const llm = fakeLLM(script);
  const agent = new BaseAgent({
    name: 't', systemPrompt: async () => 'SYS', toolNames: ['search_jets', 'propose_concierge_request'], registry, llm, maxSteps
  });
  return { agent, llm, registry };
};

const ctx = { userId: 'u1', role: 'user' };

describe('BaseAgent', () => {
  test('plain answer: one LLM call, no tools', async () => {
    const { agent, llm } = setup([textMsg('Hello')]);
    const r = await agent.run({ message: 'hi', ctx });
    expect(r).toMatchObject({ reply: 'Hello', steps: 1, proposals: [], trace: [] });
    expect(llm.requests[0].messages[0]).toEqual({ role: 'system', content: 'SYS' });
  });

  test('tool round-trip: result is fed back with the matching tool_call_id', async () => {
    const { agent, llm } = setup([toolMsg(call('c1', 'search_jets', { passengers: '8' })), textMsg('Try the G700')]);
    const r = await agent.run({ message: 'jet for 8', ctx });

    expect(r.reply).toBe('Try the G700');
    expect(r.steps).toBe(2);
    expect(r.trace).toEqual([expect.objectContaining({ tool: 'search_jets', ok: true, step: 1 })]);

    const second = llm.requests[1].messages;
    const toolReply = second.find(m => m.role === 'tool');
    expect(toolReply.tool_call_id).toBe('c1');
    expect(JSON.parse(toolReply.content).jets[0].capacity).toBe(9); // string "8" was coerced
  });

  test('history is placed between system and the new user message', async () => {
    const { agent, llm } = setup([textMsg('ok')]);
    await agent.run({ message: 'new', history: [{ role: 'user', content: 'old' }, { role: 'assistant', content: 'older' }], ctx });
    expect(llm.requests[0].messages.map(m => m.content)).toEqual(['SYS', 'old', 'older', 'new']);
  });

  test('malformed tool args are returned to the model, loop continues', async () => {
    const { agent } = setup([toolMsg(call('c1', 'search_jets', '{oops')), textMsg('Sorry, could you repeat that?')]);
    const r = await agent.run({ message: 'x', ctx });
    expect(r.trace[0].ok).toBe(false);
    expect(r.reply).toMatch(/repeat/);
  });

  test('role gating: a tool the role cannot use is not offered and cannot be called', async () => {
    const { agent, llm } = setup(
      [toolMsg(call('c1', 'search_jets', { passengers: 2 })), textMsg('cannot')],
      { roles: ['admin'] }
    );
    const r = await agent.run({ message: 'x', ctx });
    expect(llm.requests[0].tools.map(t => t.function.name)).toEqual(['propose_concierge_request']);
    expect(r.trace[0].ok).toBe(false);
  });

  test('proposals are collected and NOT executed', async () => {
    const { agent, registry } = setup([toolMsg(call('c1', 'propose_concierge_request', {})), textMsg('Waiting for your approval')]);
    const r = await agent.run({ message: 'book a chef', ctx });
    expect(r.proposals).toEqual([{ action: 'propose_concierge_request', summary: 'Chef at BOM', payload: { type: 'private_chef', details: 'x' } }]);
    expect(registry.get('propose_concierge_request').executor).not.toHaveBeenCalled();
  });

  test('every tool_call_id is answered, even calls beyond the per-step cap', async () => {
    const calls = Array.from({ length: 6 }, (_, i) => call(`c${i}`, 'search_jets', { passengers: 1 }));
    const { agent, llm } = setup([toolMsg(...calls), textMsg('done')]);
    await agent.run({ message: 'x', ctx });
    const answered = llm.requests[1].messages.filter(m => m.role === 'tool').map(m => m.tool_call_id);
    expect(answered).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5']);
    expect(JSON.parse(llm.requests[1].messages.filter(m => m.role === 'tool')[5].content).error).toMatch(/Too many/);
  });

  test('step budget: loops are cut and a final tool-less answer is forced', async () => {
    const loop = () => toolMsg(call('c', 'search_jets', { passengers: 1 }));
    const { agent, llm } = setup([loop(), loop(), loop(), textMsg('Best I found: G700')], { maxSteps: 3 });
    const r = await agent.run({ message: 'x', ctx });
    expect(r.reply).toBe('Best I found: G700');
    expect(llm.chat).toHaveBeenCalledTimes(4);
    expect(llm.requests[3].tools).toBeUndefined(); // forced final call has no tools
  });

  test('empty model output falls back to a safe message', async () => {
    const { agent } = setup([textMsg('   ')]);
    expect((await agent.run({ message: 'x', ctx })).reply).toBe(FALLBACK_REPLY);
  });

  test('LLM failure propagates so the route can return 502/503', async () => {
    const { agent } = setup([]);
    await expect(agent.run({ message: 'x', ctx })).rejects.toThrow('script exhausted');
  });
});
