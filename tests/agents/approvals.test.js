const { resolveApproval, buildApprovalMessage } = require('../../agents/core/approvals');
const { ToolRegistry } = require('../../agents/core/toolRegistry');
const { userError } = require('../../agents/core/errors');

/** In-memory store with the same atomic-claim semantics as the Mongo one. */
const memoryStore = (owner, msg) => {
  const state = { msg: { _id: 'm1', widget: 'approval', ...msg } };
  return {
    state,
    async claim({ userId, messageId, to }) {
      if (userId !== owner || messageId !== 'm1' || state.msg.widgetData.status !== 'pending') return null;
      const snapshot = JSON.parse(JSON.stringify(state.msg));
      state.msg.widgetData.status = to;
      return snapshot;
    },
    async finish({ status, result }) { Object.assign(state.msg.widgetData, { status, result }); }
  };
};

const build = (executor) => {
  const registry = new ToolRegistry().register({
    name: 'propose_charter_request', kind: 'proposal', description: 'd',
    parameters: { required: ['passengers'], properties: { passengers: { type: 'integer', minimum: 1, maximum: 10 } } },
    run: async () => ({}), executor
  });
  return registry;
};
const pending = (payload) => ({ widgetData: { action: 'propose_charter_request', payload, status: 'pending' } });
const args = (store, registry, over = {}) => ({ store, registry, conversationId: 'c1', messageId: 'm1', decision: 'approve', ctx: { userId: 'u1', role: 'user' }, ...over });

describe('approvals', () => {
  test('buildApprovalMessage shape', () => {
    expect(buildApprovalMessage({ action: 'a', summary: 's', payload: { x: 1 } })).toEqual({
      sender: 'ai', text: 's', widget: 'approval', widgetData: { action: 'a', payload: { x: 1 }, status: 'pending' }
    });
  });

  test('approve runs the executor as the JWT user and marks approved', async () => {
    const executor = jest.fn(async () => ({ requestId: 'r1' }));
    const store = memoryStore('u1', pending({ passengers: 4 }));
    const out = await resolveApproval(args(store, build(executor)));
    expect(out).toEqual({ ok: true, result: { status: 'approved', requestId: 'r1' } });
    expect(executor).toHaveBeenCalledWith({ passengers: 4 }, { userId: 'u1', role: 'user' });
    expect(store.state.msg.widgetData.status).toBe('approved');
  });

  test("another user cannot approve someone else's proposal", async () => {
    const executor = jest.fn();
    const store = memoryStore('owner', pending({ passengers: 4 }));
    const out = await resolveApproval(args(store, build(executor), { ctx: { userId: 'attacker', role: 'user' } }));
    expect(out).toMatchObject({ ok: false, status: 404 });
    expect(executor).not.toHaveBeenCalled();
  });

  test('double approve executes exactly once', async () => {
    const executor = jest.fn(async () => ({}));
    const store = memoryStore('u1', pending({ passengers: 4 }));
    const reg = build(executor);
    const [a, b] = await Promise.all([resolveApproval(args(store, reg)), resolveApproval(args(store, reg))]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(executor).toHaveBeenCalledTimes(1);
  });

  test('tampered stored payload is re-validated and refused', async () => {
    const executor = jest.fn();
    const store = memoryStore('u1', pending({ passengers: 9999 }));
    const out = await resolveApproval(args(store, build(executor)));
    expect(out).toMatchObject({ ok: false, status: 422 });
    expect(executor).not.toHaveBeenCalled();
    expect(store.state.msg.widgetData.status).toBe('failed');
  });

  test('unknown action is refused', async () => {
    const store = memoryStore('u1', { widgetData: { action: 'delete_everything', payload: {}, status: 'pending' } });
    const out = await resolveApproval(args(store, build(jest.fn())));
    expect(out).toMatchObject({ ok: false, status: 422 });
  });

  test('executor business error is surfaced, internal error is hidden', async () => {
    let store = memoryStore('u1', pending({ passengers: 4 }));
    let out = await resolveApproval(args(store, build(async () => { throw userError('Jet seats 2'); })));
    expect(out.error).toBe('Jet seats 2');

    jest.spyOn(console, 'error').mockImplementation(() => {});
    store = memoryStore('u1', pending({ passengers: 4 }));
    out = await resolveApproval(args(store, build(async () => { throw new Error('mongo://secret'); })));
    expect(out.error).toBe('Could not complete this request');
    console.error.mockRestore();
  });

  test('reject never executes', async () => {
    const executor = jest.fn();
    const store = memoryStore('u1', pending({ passengers: 4 }));
    const out = await resolveApproval(args(store, build(executor), { decision: 'reject' }));
    expect(out).toEqual({ ok: true, result: { status: 'rejected' } });
    expect(executor).not.toHaveBeenCalled();
    expect(store.state.msg.widgetData.status).toBe('rejected');
  });
});
