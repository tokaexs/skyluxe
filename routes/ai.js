const express = require('express');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const { timingSafeEqual } = require('crypto');

const requireAuth = require('../middleware/requireAuth');
const Conversation = require('../models/Conversation');
const AgentWorkflowRun = require('../models/AgentWorkflowRun');
const ARIS = require('../models/ARIS');
const registry = require('../agents/registry');
const { buildApprovalMessage, resolveApproval, mongoStore } = require('../agents/core/approvals');
const { trackEvent } = require('../lib/analytics');

const router = express.Router();

function requireAgentService(req, res, next) {
  const expected = process.env.ML_SERVICE_TOKEN;
  const supplied = req.header('X-ML-Service-Token') || '';
  if (!expected) return res.status(503).json({ success: false, error: 'Python agent authentication is not configured.' });
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    return res.status(401).json({ success: false, error: 'Unauthorized.' });
  }
  return next();
}

router.post('/internal/agent-tools/metadata', requireAgentService, (req, res) => {
  const { role, tools: requestedNames } = req.body || {};
  if (!['user', 'admin', 'executive'].includes(role) || !Array.isArray(requestedNames) || requestedNames.length > 40 || requestedNames.some(name => typeof name !== 'string')) {
    return res.status(400).json({ success: false, error: 'Invalid tool metadata request.' });
  }
  const tools = registry.resolve(requestedNames, role);
  return res.json({ tools: registry.toOpenAI(tools) });
});

router.post('/internal/agent-tools/execute', requireAgentService, async (req, res) => {
  const { name, arguments: args, userId, role } = req.body || {};
  if (typeof name !== 'string' || !['user', 'admin', 'executive'].includes(role) || !isId(userId)) {
    return res.status(400).json({ ok: false, content: JSON.stringify({ error: 'Invalid internal tool context.' }) });
  }
  const allowed = registry.resolve([name], role);
  if (!allowed.length) return res.status(403).json({ ok: false, content: JSON.stringify({ error: 'This tool is not available for the signed-in role.' }) });
  const result = await registry.execute(name, args, { userId: String(userId), role }, allowed);
  return res.json(result);
});

// Deterministic route optimization reads stored schedules directly and does
// not consume an AI-provider request/quota.
router.post('/route-optimizer', requireAuth, async (req, res) => {
  const serviceUrl = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8010').replace(/\/+$/, '');
  const serviceToken = process.env.ML_SERVICE_TOKEN;
  if (!serviceToken) return res.status(503).json({ success: false, error: 'Python agent service authentication is not configured.' });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(`${serviceUrl}/internal/v1/agents/route-optimizer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ML-Service-Token': serviceToken },
      body: JSON.stringify(req.body || {}),
      signal: controller.signal,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const status = response.status === 422 ? 400 : 503;
      const error = typeof result?.detail === 'string' ? result.detail : status === 400 ? 'Check the airport codes and route settings.' : 'Python route optimization is temporarily unavailable.';
      return res.status(status).json({ success: false, error });
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...result });
  } catch (error) {
    console.error('Python route optimization failed:', error?.name || 'Error');
    return res.status(503).json({ success: false, error: 'Python route optimization is temporarily unavailable.' });
  } finally {
    clearTimeout(timeout);
  }
});

const HISTORY_LIMIT = 10;
const MAX_MESSAGE_CHARS = 2000;
const MAX_PROPOSALS_PER_REPLY = 2;
const WORKFLOW_TIMEOUT_MS = 120_000;
const WORKFLOW_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

// Per-user limit (LLM calls cost money). requireAuth runs first, so req.user exists.
const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?._id || 'anonymous'),
  validate: false,
  message: { success: false, code: 'CHAT_RATE_LIMITED', error: 'Chat message limit reached. Please wait a minute and try again.' }
});

/**
 * Map an LLM/provider failure to a safe HTTP response + stable `code` the UI can act on.
 * Raw provider messages are never returned to the client.
 */
const classifyAiError = (error) => {
  const status = error.status; // OpenAI SDK APIError carries the provider's HTTP status
  const text = String(error.message || '');

  if (error.code === 'AI_NOT_CONFIGURED') {
    return { http: 503, code: 'AI_NOT_CONFIGURED', error: 'AI service is not configured' };
  }
  if (status === 401 || status === 403) {
    return { http: 503, code: 'AI_NOT_CONFIGURED', error: 'AI service is not configured correctly' };
  }
  if (status === 503) {
    return { http: 503, code: 'AI_UNAVAILABLE', error: 'SkyLuxe Python agent service is temporarily unavailable.' };
  }
  if (status === 429) {
    return { http: 429, code: 'AI_PROVIDER_RATE_LIMITED', error: 'The AI provider is busy right now. Please try again shortly.' };
  }
  if ((status === 400 || status === 404) && /tool|function/i.test(text)) {
    return { http: 502, code: 'AI_MODEL_UNSUPPORTED', error: 'The configured AI model does not support the tools the concierge needs.' };
  }
  return { http: 502, code: 'AI_UNAVAILABLE', error: 'Skyluxe AI is temporarily unavailable' };
};

const ctxFrom = (req) => ({ userId: String(req.user._id), role: req.user.role || 'user' });
const isId = (v) => typeof v === 'string' && mongoose.isValidObjectId(v);

async function callPythonAgent({ message, history, ctx, signal }) {
  const serviceUrl = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8010').replace(/\/+$/, '');
  const serviceToken = process.env.ML_SERVICE_TOKEN;
  if (!serviceToken) throw Object.assign(new Error('Python agent service authentication is not configured.'), { code: 'AI_NOT_CONFIGURED', status: 503 });
  let response;
  try {
    response = await fetch(`${serviceUrl}/internal/v1/agents/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ML-Service-Token': serviceToken },
      body: JSON.stringify({ message, history, context: { userId: ctx.userId, role: ctx.role } }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw Object.assign(new Error('Python agent request was interrupted.'), { code: 'AI_WORKFLOW_CANCELLED' });
    throw Object.assign(new Error('Python agent service is unavailable.'), { code: 'AI_UNAVAILABLE', status: 503 });
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = payload?.detail;
    const detailObject = detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : {};
    const status = response.status === 422 ? 400 : response.status;
    throw Object.assign(new Error(detailObject.message || (typeof detail === 'string' ? detail : 'Python agent request failed.')), {
      status,
      code: detailObject.code || (status === 429 ? 'AI_PROVIDER_RATE_LIMITED' : status === 503 ? 'AI_UNAVAILABLE' : 'AI_AGENT_ERROR'),
    });
  }
  return payload;
}

async function updateWorkflowAfterApproval({ workflowRunId, conversationId, userId, succeeded }) {
  if (!isId(workflowRunId)) return;
  const conversation = await Conversation.findOne({ _id: conversationId, user: userId }).select('messages').lean();
  if (!conversation) return;
  const pending = conversation.messages.filter(message =>
    String(message.widgetData?.workflowRunId || '') === workflowRunId
    && ['pending', 'processing'].includes(message.widgetData?.status)
  ).length;
  const status = !succeeded ? 'failed' : pending ? 'waiting_approval' : 'completed';
  const update = { status, pendingApprovalCount: pending, lastCheckpointAt: new Date() };
  if (status === 'failed' || status === 'completed') update.finishedAt = new Date();
  await AgentWorkflowRun.updateOne({ _id: workflowRunId, user: userId, status: 'waiting_approval' }, { $set: update });
}

// ---------------------------------------------------------------
// POST /api/v1/ai/chat   { message, conversationId? }
// History is read from the DB, never from the client (a client could
// forge "assistant" turns to steer the model).
// ---------------------------------------------------------------
router.post('/chat', requireAuth, chatLimiter, async (req, res) => {
  let workflowRun;
  let controller;
  let timeoutHandle;
  let rejectInterruption;
  let timedOut = false;
  let disconnected = false;
  const interruption = new Promise((_resolve, reject) => { rejectInterruption = reject; });
  const onResponseClose = () => {
    if (!res.writableEnded) {
      disconnected = true;
      controller?.abort('client_disconnected');
      rejectInterruption?.(Object.assign(new Error('Workflow interrupted'), { code: 'AI_WORKFLOW_CANCELLED' }));
    }
  };
  try {
    const { message, conversationId } = req.body || {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: 'Message is required' });
    }
    if (message.length > MAX_MESSAGE_CHARS) {
      return res.status(400).json({ success: false, error: `Message is too long (max ${MAX_MESSAGE_CHARS} characters)` });
    }
    if (conversationId !== undefined && !isId(conversationId)) {
      return res.status(400).json({ success: false, error: 'Invalid conversationId' });
    }

    const ctx = ctxFrom(req);

    let conversation;
    if (conversationId) {
      conversation = await Conversation.findOne({ _id: conversationId, user: ctx.userId });
      if (!conversation) return res.status(404).json({ success: false, error: 'Conversation not found' });
    } else {
      conversation = new Conversation({ user: ctx.userId, messages: [] });
    }

    const history = conversation.messages.slice(-HISTORY_LIMIT).map(m => {
      const turn = { role: m.sender === 'user' ? 'user' : 'assistant', content: m.text };
      if (m.sender === 'ai' && m.widgetData?.agent) turn.agent = m.widgetData.agent;
      return turn;
    });

    const startedAt = new Date();
    if (!conversation.isNew) {
      await AgentWorkflowRun.updateMany(
        { conversation: conversation._id, user: ctx.userId, status: 'waiting_user' },
        { $set: { status: 'completed', finishedAt: startedAt } }
      );
    }
    workflowRun = await AgentWorkflowRun.create({
      user: ctx.userId,
      conversation: conversation._id,
      agent: 'routing',
      status: 'running',
      startedAt,
      lastCheckpointAt: startedAt,
      expiresAt: new Date(startedAt.getTime() + WORKFLOW_RETENTION_MS)
    });
    controller = new AbortController();
    res.on('close', onResponseClose);
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort('deadline_exceeded');
      rejectInterruption(Object.assign(new Error('Workflow deadline exceeded'), { code: 'AI_WORKFLOW_TIMEOUT' }));
    }, WORKFLOW_TIMEOUT_MS);
    timeoutHandle.unref?.();

    const started = Date.now();
    const result = await Promise.race([callPythonAgent({
      message: message.trim(), history, ctx, signal: controller.signal
    }), interruption]);
    if (controller.signal.aborted) {
      throw Object.assign(new Error('Workflow interrupted'), { code: timedOut ? 'AI_WORKFLOW_TIMEOUT' : 'AI_WORKFLOW_CANCELLED' });
    }
    const toolCheckpoints = (result.trace || []).slice(-40).map(item => ({
      step: Number(item.step) || 0,
      tool: String(item.tool || 'unknown').slice(0, 100),
      ok: Boolean(item.ok),
      durationMs: Math.max(0, Number(item.ms) || 0),
      createdAt: new Date()
    }));
    await AgentWorkflowRun.updateOne({ _id: workflowRun._id, user: ctx.userId, status: 'running' }, {
      $set: { currentStep: Number(result.steps) || 0, lastCheckpointAt: new Date() },
      ...(toolCheckpoints.length ? { $push: { toolCheckpoints: { $each: toolCheckpoints, $slice: -40 } } } : {})
    });

    const before = conversation.messages.length;
    conversation.messages.push({ sender: 'user', text: message.trim() });
    const interaction = result.interaction && result.interaction.options?.length >= 2
      ? result.interaction
      : null;
    conversation.messages.push({
      sender: 'ai',
      text: result.reply,
      ...(interaction ? { widget: 'choices' } : {}),
      widgetData: {
        agent: result.agent,
        ...(result.intent ? { intent: result.intent } : {}),
        ...(result.selectedAgents ? { selectedAgents: result.selectedAgents } : {}),
        ...(result.verification ? { verification: result.verification } : {}),
        ...(typeof result.providerGenerated === 'boolean' ? { providerGenerated: result.providerGenerated } : {}),
        ...(interaction ? { question: interaction.question, options: interaction.options } : {})
      }
    });
    result.proposals.slice(0, MAX_PROPOSALS_PER_REPLY).forEach(p => conversation.messages.push(buildApprovalMessage(p, workflowRun._id)));
    await conversation.save();
    const pendingApprovalCount = conversation.messages.filter(m =>
      String(m.widgetData?.workflowRunId || '') === String(workflowRun._id) && m.widgetData?.status === 'pending'
    ).length;
    const runStatus = pendingApprovalCount > 0 ? 'waiting_approval' : interaction ? 'waiting_user' : 'completed';
    const workflowUpdate = {
      agent: result.agent,
      status: runStatus,
      pendingApprovalCount,
      lastCheckpointAt: new Date()
    };
    if (result.intent) workflowUpdate.intent = result.intent;
    if (result.selectedAgents) workflowUpdate.selectedAgents = result.selectedAgents;
    if (result.executionSteps) workflowUpdate.executionSteps = result.executionSteps;
    if (result.verification) workflowUpdate.verification = result.verification;
    if (typeof result.providerGenerated === 'boolean') workflowUpdate.providerGenerated = result.providerGenerated;
    if (result.reply) workflowUpdate.finalResponse = result.reply.slice(0, 5000);
    if (runStatus === 'completed') workflowUpdate.finishedAt = new Date();
    await AgentWorkflowRun.updateOne({ _id: workflowRun._id, user: ctx.userId }, { $set: workflowUpdate });
    // Analytics must never add database buffer time to a user-facing chat turn.
    void trackEvent(req, 'concierge_interaction', {
      conversationId: String(conversation._id),
      agent: result.agent,
      eventCount: 1
    });

    const approvals = conversation.messages.slice(before + 2).map(m => ({
      messageId: String(m._id),
      action: m.widgetData.action,
      summary: m.text,
      payload: m.widgetData.payload,
      status: m.widgetData.status
    }));

    // Observability: reuse ARIS InferenceLog. Fire and forget.
    ARIS.InferenceLog.create({
      query: message.trim().slice(0, 500),
      inputData: { agent: result.agent, userId: ctx.userId },
      prediction: { steps: result.steps, tools: result.trace, proposals: result.proposals.map(p => p.action) },
      latencyMs: Date.now() - started
    }).catch(() => {});

    return res.json({
      success: true,
      conversationId: String(conversation._id),
      workflowId: String(workflowRun._id),
      agent: result.agent,
      reply: result.reply,
      trace: result.trace,
      ...(result.intent ? { intent: result.intent } : {}),
      ...(result.selectedAgents ? { selectedAgents: result.selectedAgents } : {}),
      ...(result.executionSteps ? { executionSteps: result.executionSteps } : {}),
      ...(result.verification ? { verification: result.verification } : {}),
      ...(typeof result.providerGenerated === 'boolean' ? { providerGenerated: result.providerGenerated } : {}),
      approvals,
      interaction
    });
  } catch (error) {
    const wasTimedOut = timedOut || error.code === 'AI_WORKFLOW_TIMEOUT';
    const wasCancelled = disconnected || error.code === 'AI_WORKFLOW_CANCELLED';
    if (workflowRun) {
      await AgentWorkflowRun.updateOne({ _id: workflowRun._id, user: String(req.user?._id) }, {
        $set: {
          status: wasTimedOut ? 'timed_out' : wasCancelled ? 'cancelled' : 'failed',
          failureCode: wasTimedOut ? 'deadline_exceeded' : wasCancelled ? 'client_disconnected' : String(error.code || 'agent_error').slice(0, 80),
          finishedAt: new Date(),
          lastCheckpointAt: new Date()
        }
      }).catch(() => {});
    }
    if (disconnected || res.headersSent) return;
    if (wasTimedOut) return res.status(504).json({ success: false, code: 'AI_WORKFLOW_TIMEOUT', error: 'This request took too long. Please try again.', ...(workflowRun ? { workflowId: String(workflowRun._id) } : {}) });
    if (wasCancelled) return;
    const mapped = classifyAiError(error);
    if (mapped.code !== 'AI_NOT_CONFIGURED') console.error('AI chat error:', error);
    return res.status(mapped.http).json({ success: false, code: mapped.code, error: mapped.error, ...(workflowRun ? { workflowId: String(workflowRun._id) } : {}) });
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    res.removeListener('close', onResponseClose);
  }
});

// ---------------------------------------------------------------
// POST /api/v1/ai/approve | /reject   { conversationId, messageId }
// ---------------------------------------------------------------
const decide = (decision) => async (req, res) => {
  const { conversationId, messageId } = req.body || {};
  if (!isId(conversationId) || !isId(messageId)) {
    return res.status(400).json({ success: false, error: 'conversationId and messageId are required' });
  }
  try {
    const out = await resolveApproval({
      store: mongoStore(Conversation),
      registry,
      conversationId,
      messageId,
      decision,
      ctx: ctxFrom(req)
    });
    await updateWorkflowAfterApproval({
      workflowRunId: out.result?.workflowRunId,
      conversationId,
      userId: ctxFrom(req).userId,
      succeeded: out.ok
    });
    if (!out.ok) return res.status(out.status || 400).json({ success: false, error: out.error });
    return res.json({ success: true, ...out.result });
  } catch (error) {
    console.error(`AI ${decision} error:`, error);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

router.post('/approve', requireAuth, decide('approve'));
router.post('/reject', requireAuth, decide('reject'));

// ---------------------------------------------------------------
// Admin-only live agent directory and recent execution feed.
// These report registered paths and persisted workflow state, not model
// quality or provider uptime.
// ---------------------------------------------------------------
const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ success: false, error: 'Administrator access is required.' });
  next();
};

const agentSummaries = {
  concierge: 'Handles member travel and concierge requests, with member approval for consequential requests.',
  aircraft_advisor: 'Searches the listed private fleet and explains transparent aircraft fit rankings.',
  flight_recommendation: 'Searches and ranks commercial flight options using available provider or stored schedule data.',
  flight_reliability: 'Reports eligible historical flight outcomes and withholds unsupported probabilities.',
  itinerary_planner: 'Collects trip requirements and coordinates dated itinerary search snapshots.',
  route_optimizer: 'Orders stored flight segments and checks the implemented connection buffer.',
  destination_intelligence: 'Lists destinations present in supported SkyLuxe schedule records.',
  membership_advisor: 'Explains listed membership plans and caller-owned tier information.',
  experiences_concierge: 'Collects concierge service preferences and prepares approval-gated requests.',
  disruption_assistant: 'Reviews the signed-in member’s recorded upcoming bookings for disruptions.',
  seat_advisor: 'Reports cabin-level seat inventory where stored; it does not assign seats.',
  rewards_wallet_advisor: 'Explains the member’s recorded rewards balance and catalog options.',
  support_policy: 'Answers from implemented support rules and approved knowledge sources when available.',
  security_sentinel: 'Summarizes the signed-in member’s security activity without exposing raw device data.',
  passport_coach: 'Summarizes caller-owned passport and supported destination records.',
  demand_agent: 'Reports recorded route search counts to administrators.',
  pricing_agent: 'Reports stored commercial fare snapshots and member-scoped listed charter rates; it does not invent a total charter quote.',
  operations_agent: 'Summarizes stored flight status records for administrators.',
  fleet_route_agent: 'Summarizes listed fleet and charter-request activity for administrators.',
  customer_insights_agent: 'Reports aggregate customer and membership counts to administrators.',
  executive_agent: 'Combines recorded business aggregates for administrator summaries.'
};

router.get('/admin/agents', requireAuth, requireAdmin, async (_req, res) => {
  const serviceUrl = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8010').replace(/\/+$/, '');
  const serviceToken = process.env.ML_SERVICE_TOKEN;
  if (!serviceToken) return res.status(503).json({ success: false, error: 'Python agent service authentication is not configured.' });
  try {
    const response = await fetch(`${serviceUrl}/internal/v1/agents/registry`, {
      headers: { 'X-ML-Service-Token': serviceToken }
    });
    if (!response.ok) return res.status(503).json({ success: false, error: 'Python agent catalog is unavailable.' });
    const catalog = await response.json();
    const agents = (catalog.agents || []).map(definition => {
      const toolNames = definition.tools || [];
      const availableTools = registry.resolve(toolNames, definition.access === 'administrator' ? 'admin' : 'user');
      return {
        id: definition.id,
        name: definition.name || definition.id.replaceAll('_', ' '),
        description: agentSummaries[definition.id] || 'Uses its registered tools to answer requests within its assigned scope.',
        access: definition.access,
        executionPath: 'python-fastapi',
        toolCount: toolNames.length,
        availableToolCount: availableTools.length,
        tools: availableTools.map(tool => tool.name)
      };
    });
    return res.json({
      success: true,
      provider: { name: 'OpenRouter', configured: Boolean(process.env.AGENT_PROVIDER_API_KEY || process.env.OPENROUTER_API_KEY) },
      routing: 'python-fastapi intent router',
      agents
    });
  } catch (_error) {
    return res.status(503).json({ success: false, error: 'Python agent catalog is unavailable.' });
  }
});

router.get('/admin/workflows', requireAuth, requireAdmin, async (req, res) => {
  const requestedLimit = Number.parseInt(req.query.limit, 10);
  const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 50)) : 20;
  const workflows = await AgentWorkflowRun.find({})
    .sort({ createdAt: -1 })
    .limit(limit)
    .select('agent status currentStep pendingApprovalCount toolCheckpoints intent selectedAgents executionSteps verification finalResponse providerGenerated failureCode startedAt lastCheckpointAt finishedAt createdAt')
    .lean();
  res.json({ success: true, workflows });
});

router.get('/workflows/:id', requireAuth, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid workflow id' });
  const workflow = await AgentWorkflowRun.findOne({ _id: req.params.id, user: req.user._id })
    .select('conversation agent status currentStep pendingApprovalCount toolCheckpoints intent selectedAgents executionSteps verification finalResponse providerGenerated failureCode startedAt lastCheckpointAt finishedAt createdAt')
    .lean();
  if (!workflow) return res.status(404).json({ success: false, error: 'Workflow not found' });
  return res.json({ success: true, workflow });
});

// ---------------------------------------------------------------
// GET /api/v1/ai/conversations/:id   (reload chat UI)
// ---------------------------------------------------------------
router.get('/conversations/:id', requireAuth, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid id' });
  const conv = await Conversation.findOne({ _id: req.params.id, user: req.user._id }).lean();
  if (!conv) return res.status(404).json({ success: false, error: 'Conversation not found' });
  res.json({ success: true, conversation: conv });
});

module.exports = router;
