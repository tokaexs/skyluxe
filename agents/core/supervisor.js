/** Small dependency-aware planner for composing existing registered agents.
 * Each plan step is executed through the existing tool registry and caller role.
 */
function validatePlan(steps) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 12) throw new Error('Execution plan must contain 1–12 steps.');
  const ids = new Set();
  for (const step of steps) {
    if (!step?.id || ids.has(step.id) || !step.agent || !step.tool || !Array.isArray(step.dependsOn || [])) {
      throw new Error('Execution plan contains an invalid or duplicate step.');
    }
    ids.add(step.id);
  }
  for (const step of steps) {
    for (const dependency of step.dependsOn || []) {
      if (!ids.has(dependency) || dependency === step.id) throw new Error(`Unknown dependency for plan step ${step.id}.`);
    }
  }
}

async function executePlan({ steps, dispatch, onStep = async () => {}, signal }) {
  validatePlan(steps);
  const state = new Map(steps.map(step => [step.id, { ...step, status: 'queued', result: null, error: null }]));
  let finished = 0;

  while (finished < steps.length) {
    if (signal?.aborted) throw Object.assign(new Error('Workflow interrupted'), { code: 'AI_WORKFLOW_INTERRUPTED' });
    const ready = steps.filter(step => state.get(step.id).status === 'queued'
      && (step.dependsOn || []).every(id => ['completed'].includes(state.get(id).status)));
    const blocked = steps.filter(step => state.get(step.id).status === 'queued'
      && (step.dependsOn || []).some(id => ['failed', 'skipped'].includes(state.get(id).status)));

    for (const step of blocked) {
      const entry = state.get(step.id);
      entry.status = 'skipped';
      entry.error = 'A prerequisite step failed.';
      finished++;
      await onStep({ ...entry });
    }
    if (!ready.length) {
      if (finished >= steps.length) break;
      throw new Error('Execution plan has a dependency cycle.');
    }

    // Independent read steps run concurrently. Dependencies enforce ordering.
    await Promise.all(ready.map(async step => {
      const entry = state.get(step.id);
      entry.status = 'running';
      entry.startedAt = new Date();
      await onStep({ ...entry });
      try {
        const dependencyResults = Object.fromEntries((step.dependsOn || []).map(id => [id, state.get(id).result]));
        entry.result = await dispatch(step, dependencyResults);
        entry.status = 'completed';
      } catch (error) {
        entry.status = 'failed';
        entry.error = String(error?.code || 'step_failed').slice(0, 160);
      }
      entry.finishedAt = new Date();
      finished++;
      await onStep({ ...entry });
    }));
  }

  const results = steps.map(step => state.get(step.id));
  return { steps: results, failed: results.some(step => step.status === 'failed' || step.status === 'skipped') };
}

function decodeToolResult(result) {
  if (!result.ok) throw Object.assign(new Error('Registered tool failed.'), { code: 'AGENT_TOOL_FAILED', detail: result.content });
  if (result.proposal) return { proposal: result.proposal, content: result.content };
  try { return JSON.parse(result.content); } catch { return result.content; }
}

function registeredToolDispatcher({ definitions, registry, ctx, onTool = async () => {} }) {
  return async (step, dependencyResults) => {
    const definition = definitions[step.agent];
    if (!definition || !definition.tools.includes(step.tool)) throw Object.assign(new Error('Agent is not authorized for the planned tool.'), { code: 'PLAN_TOOL_NOT_ALLOWED' });
    const allowed = registry.resolve(definition.tools, ctx.role);
    const tool = registry.get(step.tool);
    if (!tool || !allowed.includes(tool)) throw Object.assign(new Error('Tool is unavailable for this role.'), { code: 'PLAN_TOOL_UNAVAILABLE' });
    const args = typeof step.args === 'function' ? step.args(dependencyResults) : (step.args || {});
    const startedAt = Date.now();
    const result = await registry.execute(step.tool, args, ctx, allowed);
    const durationMs = Date.now() - startedAt;
    await onTool({ agent: step.agent, step: step.id, tool: step.tool, ok: result.ok, durationMs });
    return decodeToolResult(result);
  };
}

module.exports = { validatePlan, executePlan, registeredToolDispatcher, decodeToolResult };
