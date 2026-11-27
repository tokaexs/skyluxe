/**
 * BaseAgent: the LLM <-> tools loop.
 *
 *   system + history + user
 *        │
 *        ▼
 *   ┌─> llm.chat(tools) ── no tool_calls ──> final reply
 *   │        │ tool_calls
 *   │        ▼
 *   │   registry.execute() each call (role-gated, validated, never throws)
 *   └────────┘   (max `maxSteps` rounds)
 */
const FALLBACK_REPLY = 'I could not complete that just now. Please try again in a moment.';
const MAX_CALLS_PER_STEP = 4;
const { verifyKnowledgeResult } = require('./verification');

function groundedKnowledgeReply(result, verification) {
  if (verification.status !== 'verified') {
    const evidenceTitles = (result.evidence || []).map(item => item.title).filter(Boolean);
    const sources = evidenceTitles.length ? ` Retrieved sources: ${[...new Set(evidenceTitles)].join('; ')}.` : '';
    return `I could not return a verified, source-grounded answer. ${result.message || verification.findings[0] || 'The knowledge answer is unavailable.'}${sources}`;
  }
  const refs = verification.citations.map(citation => {
    const location = citation.page ? `, p. ${citation.page}` : citation.section ? `, ${citation.section}` : '';
    return `${citation.title} (v${citation.version}${location})`;
  });
  return `${result.answer}\n\nSources: ${refs.join('; ')}`;
}

class BaseAgent {
  /**
   * @param {object} cfg
   * @param {string} cfg.name
   * @param {(ctx:object)=>Promise<string>|string} cfg.systemPrompt
   * @param {string[]} cfg.toolNames
   * @param {import('./toolRegistry').ToolRegistry} cfg.registry
   * @param {{chat:Function}} cfg.llm
   * @param {number} [cfg.maxSteps]
   */
  constructor({ name, systemPrompt, toolNames, registry, llm, maxSteps = 5 }) {
    this.name = name;
    this.systemPrompt = systemPrompt;
    this.toolNames = toolNames;
    this.registry = registry;
    this.llm = llm;
    this.maxSteps = maxSteps;
  }

  /**
   * @param {{message:string, history?:Array<{role:string,content:string}>, ctx:{userId:string, role:string}}} input
   * @returns {Promise<{reply:string, proposals:Array, trace:Array, steps:number}>}
   */
  async run({ message, history = [], ctx, onCheckpoint = async () => {}, onWorkflowEvent = async () => {} }) {
    const tools = this.registry.resolve(this.toolNames, ctx.role);
    const openaiTools = this.registry.toOpenAI(tools);

    const messages = [
      { role: 'system', content: await this.systemPrompt(ctx) },
      ...history.map(({ role, content }) => ({ role, content })),
      { role: 'user', content: message }
    ];

    const proposals = [];
    const trace = [];
    let interaction;

    for (let step = 1; step <= this.maxSteps; step++) {
      if (ctx.signal?.aborted) throw Object.assign(new Error('Workflow interrupted'), { code: 'AI_WORKFLOW_INTERRUPTED' });
      await onCheckpoint({ type: 'step_started', step });
      const msg = await this.llm.chat({ messages, tools: openaiTools, signal: ctx.signal });
      const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];

      if (calls.length === 0) {
        return { reply: (msg.content || '').trim() || FALLBACK_REPLY, proposals, trace, steps: step };
      }

      messages.push({ role: 'assistant', content: msg.content || null, tool_calls: calls });

      // Every tool_call_id must be answered or the API rejects the next request.
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i];
        const name = call.function?.name;

        if (i >= MAX_CALLS_PER_STEP) {
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: 'Too many tool calls in one step' }) });
          continue;
        }

        const t0 = Date.now();
        const result = await this.registry.execute(name, call.function?.arguments, ctx, tools);
        const durationMs = Date.now() - t0;
        trace.push({ step, tool: name, ok: result.ok, ms: durationMs });
        await onCheckpoint({ type: 'tool_finished', step, tool: name, ok: result.ok, durationMs });
        if (ctx.signal?.aborted) throw Object.assign(new Error('Workflow interrupted'), { code: 'AI_WORKFLOW_INTERRUPTED' });
        if (result.proposal) proposals.push(result.proposal);
        if (result.interaction) interaction = result.interaction;

        if (name === 'search_oracle_knowledge' && this.name === 'support_policy' && trace.length === 1) {
          let knowledge;
          try { knowledge = JSON.parse(result.content); } catch { knowledge = { status: 'unavailable', message: 'Knowledge service returned an invalid response.' }; }
          const verification = verifyKnowledgeResult(knowledge);
          const selectedAgents = ['support_policy', 'verification_agent'];
          const reply = groundedKnowledgeReply(knowledge, verification);
          const executionSteps = [
            { id: 'knowledge_retrieval', agent: 'support_policy', tool: name, status: 'completed', resultSummary: `${(knowledge.evidence || []).length} retrieved source chunk(s)` },
            { id: 'citation_verification', agent: 'verification_agent', tool: 'verify_knowledge_citations', status: verification.status === 'verified' ? 'completed' : 'failed', resultSummary: verification.findings[0] }
          ];
          await onWorkflowEvent({ type: 'plan', intent: 'knowledge_research', selectedAgents, executionSteps });
          await onWorkflowEvent({ type: 'verification', verification });
          await onWorkflowEvent({ type: 'final', finalResponse: reply, providerGenerated: verification.status === 'verified' });
          await onCheckpoint({ type: 'tool_finished', step, tool: 'verify_knowledge_citations', ok: verification.status === 'verified', durationMs: 0 });
          return {
            reply, proposals, trace, steps: step, intent: 'knowledge_research', selectedAgents,
            executionSteps, verification, providerGenerated: verification.status === 'verified'
          };
        }

        messages.push({ role: 'tool', tool_call_id: call.id, content: result.content });
      }

      if (interaction) {
        return {
          reply: interaction.question,
          interaction,
          proposals,
          trace,
          steps: step
        };
      }
    }

    // Step budget exhausted: force a plain answer from what we gathered.
    const last = await this.llm.chat({
      messages: [...messages, { role: 'user', content: 'Answer the user now using only the information above. Do not call tools.' }],
      signal: ctx.signal
    });
    return { reply: (last.content || '').trim() || FALLBACK_REPLY, proposals, trace, steps: this.maxSteps };
  }
}

module.exports = { BaseAgent, FALLBACK_REPLY };
