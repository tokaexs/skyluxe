const { ToolRegistry, validateArgs } = require('../../agents/core/toolRegistry');

const readTool = (over = {}) => ({
  name: 'search',
  description: 'd',
  parameters: {
    required: ['passengers'],
    properties: {
      passengers: { type: 'integer', minimum: 1, maximum: 60 },
      type: { type: 'string', maxLength: 10 },
      amenities: { type: 'array', maxItems: 2, items: { type: 'string' } }
    }
  },
  run: async (args) => ({ got: args }),
  ...over
});

describe('validateArgs', () => {
  const schema = readTool().parameters;

  test('coerces numeric strings, trims, drops unknown keys', () => {
    expect(validateArgs(schema, { passengers: '8', type: '  heavy ', evil: 'x' }))
      .toEqual({ passengers: 8, type: 'heavy' });
  });

  test.each([
    [{}, /passengers: is required/],
    [{ passengers: 0 }, />= 1/],
    [{ passengers: 2.5 }, /integer/],
    [{ passengers: 'abc' }, /number/],
    [{ passengers: 2, type: 'x'.repeat(11) }, /at most 10/],
    [{ passengers: 2, amenities: ['a', 'b', 'c'] }, /at most 2 items/]
  ])('rejects %j', (args, re) => {
    expect(() => validateArgs(schema, args)).toThrow(re);
  });

  test('validates nested objects with paths', () => {
    const s = { required: ['d'], properties: { d: { type: 'object', required: ['t'], properties: { t: { type: 'string', pattern: '^\\d\\d:\\d\\d$' } } } } };
    expect(() => validateArgs(s, { d: { t: '9am' } })).toThrow(/d\.t: has invalid format/);
    expect(() => validateArgs(s, { d: {} })).toThrow(/d\.t: is required/);
  });
});

describe('ToolRegistry', () => {
  let reg;
  beforeEach(() => { reg = new ToolRegistry().register(readTool()); });

  test('rejects duplicates and proposal tools without executor', () => {
    expect(() => reg.register(readTool())).toThrow(/Duplicate/);
    expect(() => reg.register(readTool({ name: 'p', kind: 'proposal' }))).toThrow(/executor/);
  });

  test('resolve() filters by role', () => {
    reg.register(readTool({ name: 'admin_only', roles: ['admin'] }));
    expect(reg.resolve(['search', 'admin_only'], 'user').map(t => t.name)).toEqual(['search']);
    expect(reg.resolve(['search', 'admin_only'], 'admin').map(t => t.name)).toEqual(['search', 'admin_only']);
  });

  test('execute passes ctx and validated args; tool never sees LLM-supplied identity', async () => {
    const run = jest.fn(async () => ({ ok: 1 }));
    reg.register(readTool({ name: 'whoami', run }));
    const allowed = reg.resolve(['whoami'], 'user');
    const out = await reg.execute('whoami', '{"passengers":"3","userId":"attacker"}', { userId: 'u1', role: 'user' }, allowed);
    expect(out.ok).toBe(true);
    expect(run).toHaveBeenCalledWith({ passengers: 3 }, { userId: 'u1', role: 'user' });
  });

  test('execute never throws: bad JSON, unknown tool, not-allowed tool, tool crash', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const boom = readTool({ name: 'boom', run: async () => { throw new Error('db password leaked'); } });
    reg.register(boom);
    const allowed = reg.resolve(['search', 'boom'], 'user');
    const ctx = { userId: 'u1', role: 'user' };

    expect((await reg.execute('search', '{not json', ctx, allowed)).ok).toBe(false);
    expect((await reg.execute('nope', '{}', ctx, allowed)).ok).toBe(false);
    expect((await reg.execute('search', '{}', ctx, [])).ok).toBe(false); // exists but not allowed

    const crash = await reg.execute('boom', '{"passengers":1}', ctx, allowed);
    expect(crash.ok).toBe(false);
    expect(crash.content).not.toMatch(/password/); // internals hidden from the model
    expect(spy).toHaveBeenCalled(); // but logged server-side
    spy.mockRestore();
  });

  test('userMessage errors are visible to the model', async () => {
    reg.register(readTool({ name: 'biz', run: async () => { throw Object.assign(new Error('x'), { userMessage: 'Jet seats 8' }); } }));
    const out = await reg.execute('biz', '{"passengers":1}', {}, reg.resolve(['biz'], 'user'));
    expect(out.content).toMatch(/Jet seats 8/);
  });

  test('proposal tools do not execute: they return a proposal + pending note', async () => {
    const executor = jest.fn();
    reg.register({
      name: 'propose_x', kind: 'proposal', description: 'd', parameters: { properties: {} },
      run: async () => ({ summary: 'Do X', payload: { a: 1 } }), executor
    });
    const out = await reg.execute('propose_x', '{}', {}, reg.resolve(['propose_x'], 'user'));
    expect(executor).not.toHaveBeenCalled();
    expect(out.proposal).toEqual({ action: 'propose_x', summary: 'Do X', payload: { a: 1 } });
    expect(out.content).toMatch(/pending_user_approval/);
  });

  test('large results are truncated', async () => {
    reg.register(readTool({ name: 'big', run: async () => 'x'.repeat(20000) }));
    const out = await reg.execute('big', '{"passengers":1}', {}, reg.resolve(['big'], 'user'));
    expect(out.content.length).toBeLessThan(6100);
  });

  test('toOpenAI produces function-calling format', () => {
    const [t] = reg.toOpenAI(reg.resolve(['search'], 'user'));
    expect(t.type).toBe('function');
    expect(t.function.parameters.type).toBe('object');
    expect(t.function.parameters.required).toEqual(['passengers']);
  });
});
