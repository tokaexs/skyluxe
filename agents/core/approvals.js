/**
 * Human-in-the-loop gate.
 *
 * Proposal tools return a proposal; the chat route stores it as a conversation
 * message with widget='approval'. Only POST /ai/approve executes it, using the
 * identity from the JWT, after re-validating the stored payload.
 *
 * status: pending -> processing -> approved | failed      (or pending -> rejected)
 * `processing` is claimed atomically so a double tap can't execute twice.
 */
const { validateArgs } = require('./toolRegistry');

const buildApprovalMessage = (proposal, workflowRunId) => ({
  sender: 'ai',
  text: proposal.summary,
  widget: 'approval',
  widgetData: {
    action: proposal.action,
    payload: proposal.payload,
    status: 'pending',
    ...(workflowRunId ? { workflowRunId: String(workflowRunId) } : {})
  }
});

/** Mongoose-backed store. Injected so tests can use a fake. */
const mongoStore = (Conversation) => ({
  async claim({ conversationId, userId, messageId, to }) {
    const conv = await Conversation.findOneAndUpdate(
      {
        _id: conversationId,
        user: userId, // ownership check lives in the query itself
        messages: { $elemMatch: { _id: messageId, widget: 'approval', 'widgetData.status': 'pending' } }
      },
      { $set: { 'messages.$.widgetData.status': to } },
      { new: false }
    ).lean();
    if (!conv) return null;
    return conv.messages.find(m => String(m._id) === String(messageId));
  },
  async finish({ conversationId, messageId, status, result }) {
    await Conversation.updateOne(
      { _id: conversationId, 'messages._id': messageId },
      { $set: { 'messages.$.widgetData.status': status, 'messages.$.widgetData.result': result } }
    );
  }
});

/**
 * @returns {Promise<{ok:boolean, status?:number, error?:string, result?:object}>}
 */
async function resolveApproval({ store, registry, conversationId, messageId, decision, ctx }) {
  if (decision === 'reject') {
    const msg = await store.claim({ conversationId, userId: ctx.userId, messageId, to: 'rejected' });
    if (!msg) return { ok: false, status: 404, error: 'No pending approval found' };
    return { ok: true, result: { status: 'rejected', workflowRunId: msg.widgetData?.workflowRunId } };
  }

  const msg = await store.claim({ conversationId, userId: ctx.userId, messageId, to: 'processing' });
  if (!msg) return { ok: false, status: 404, error: 'No pending approval found (already handled?)' };

  const { action, payload } = msg.widgetData || {};
  const tool = registry.get(action);

  try {
    if (!tool || tool.kind !== 'proposal') throw Object.assign(new Error('Unknown action'), { userMessage: 'Unknown action' });
    // Never trust the stored payload blindly: re-validate, then run as the JWT user.
    const clean = validateArgs(tool.parameters, payload);
    const result = await tool.executor(clean, ctx);
    await store.finish({ conversationId, messageId, status: 'approved', result });
    return { ok: true, result: { status: 'approved', ...result, workflowRunId: msg.widgetData?.workflowRunId } };
  } catch (e) {
    if (!e.userMessage && !e.isValidation) console.error('[approval]', e);
    const error = e.userMessage || (e.isValidation ? e.message : 'Could not complete this request');
    await store.finish({ conversationId, messageId, status: 'failed', result: { error } });
    return { ok: false, status: 422, error, result: { workflowRunId: msg.widgetData?.workflowRunId } };
  }
}

module.exports = { buildApprovalMessage, resolveApproval, mongoStore };
