/**
 * Tool registry.
 *
 * A tool is:
 *   {
 *     name, description,
 *     parameters: JSON-schema subset (object/string/number/integer/boolean/array,
 *                 enum, minimum, maximum, minLength, maxLength, pattern, items, required),
 *     roles?: string[]            // who may use it (default: any authenticated role)
 *     kind?: 'read' | 'proposal'  // 'proposal' tools NEVER change state themselves
 *     run(args, ctx)              // read tools: returns data.  proposal tools: returns
 *                                 // { summary, payload } describing what *would* happen.
 *     executor?(payload, ctx)     // proposal tools only: runs after the user approves
 *   }
 *
 * ctx = { userId, role }  comes from the verified JWT, never from the LLM.
 * The LLM only ever supplies `args`.
 */

const MAX_RESULT_CHARS = 6000;

// ---------- minimal JSON-schema validation / sanitising ----------
const fail = (path, msg) => {
  const err = new Error(`${path || 'arguments'}: ${msg}`);
  err.isValidation = true;
  throw err;
};

function coerce(schema, value, path) {
  const type = schema.type;

  if (value === undefined || value === null) return undefined;

  if (type === 'string') {
    if (typeof value !== 'string') fail(path, 'must be a string');
    const v = value.trim();
    if (schema.minLength !== undefined && v.length < schema.minLength) fail(path, `must be at least ${schema.minLength} chars`);
    if (schema.maxLength !== undefined && v.length > schema.maxLength) fail(path, `must be at most ${schema.maxLength} chars`);
    if (schema.enum && !schema.enum.includes(v)) fail(path, `must be one of ${schema.enum.join(', ')}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(v)) fail(path, `has invalid format`);
    return v;
  }

  if (type === 'number' || type === 'integer') {
    // LLMs often send numbers as strings ("8"); accept those.
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n)) fail(path, 'must be a number');
    if (type === 'integer' && !Number.isInteger(n)) fail(path, 'must be an integer');
    if (schema.minimum !== undefined && n < schema.minimum) fail(path, `must be >= ${schema.minimum}`);
    if (schema.maximum !== undefined && n > schema.maximum) fail(path, `must be <= ${schema.maximum}`);
    return n;
  }

  if (type === 'boolean') {
    if (typeof value !== 'boolean') fail(path, 'must be a boolean');
    return value;
  }

  if (type === 'array') {
    if (!Array.isArray(value)) fail(path, 'must be an array');
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(path, `at most ${schema.maxItems} items`);
    return value.map((item, i) => coerce(schema.items || {}, item, `${path}[${i}]`));
  }

  if (type === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) fail(path, 'must be an object');
    const out = {};
    const props = schema.properties || {};
    for (const key of Object.keys(props)) {   // unknown keys are dropped on purpose
      const v = coerce(props[key], value[key], path ? `${path}.${key}` : key);
      if (v !== undefined) out[key] = v;
    }
    for (const req of schema.required || []) {
      if (out[req] === undefined) fail(path ? `${path}.${req}` : req, 'is required');
    }
    return out;
  }

  return value;
}

const validateArgs = (schema, args) =>
  coerce({ type: 'object', ...(schema || { properties: {} }) }, args ?? {}, '');

// ---------- registry ----------
class ToolRegistry {
  constructor() {
    this.tools = new Map();
  }

  register(tool) {
    if (!tool?.name || typeof tool.run !== 'function') {
      throw new Error('Tool needs a name and a run() function');
    }
    if (this.tools.has(tool.name)) throw new Error(`Duplicate tool: ${tool.name}`);
    if (tool.kind === 'proposal' && typeof tool.executor !== 'function') {
      throw new Error(`Proposal tool ${tool.name} needs an executor()`);
    }
    this.tools.set(tool.name, { kind: 'read', ...tool });
    return this;
  }

  get(name) {
    return this.tools.get(name);
  }

  /** Tools an agent may use for this role. */
  resolve(names, role) {
    return names
      .map(n => this.tools.get(n))
      .filter(t => t && (!t.roles || t.roles.includes(role)));
  }

  /** OpenAI/OpenRouter function-calling format. */
  toOpenAI(tools) {
    return tools.map(t => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: { type: 'object', ...(t.parameters || { properties: {} }) }
      }
    }));
  }

  /**
   * Run a tool call from the LLM. NEVER throws: errors are returned to the
   * model as data so it can recover or apologise honestly.
   * @returns {{ok:boolean, content:string, proposal?:object}}
   */
  async execute(name, rawArgs, ctx, allowed) {
    const tool = this.tools.get(name);
    if (!tool || !allowed.includes(tool)) {
      return { ok: false, content: JSON.stringify({ error: `Unknown tool: ${name}` }) };
    }

    let args;
    try {
      const parsed = typeof rawArgs === 'string' ? (rawArgs.trim() ? JSON.parse(rawArgs) : {}) : (rawArgs || {});
      args = validateArgs(tool.parameters, parsed);
    } catch (e) {
      return { ok: false, content: JSON.stringify({ error: `Invalid arguments - ${e.message}` }) };
    }

    try {
      const out = await tool.run(args, ctx);

      if (tool.kind === 'proposal') {
        // Nothing has been executed. The user must approve in the UI.
        const proposal = { action: tool.name, summary: out.summary, payload: out.payload };
        return {
          ok: true,
          proposal,
          content: JSON.stringify({
            status: 'pending_user_approval',
            summary: out.summary,
            note: 'NOT executed yet. The user must tap Approve in the app. Do not say it is booked or confirmed.'
          })
        };
      }

      if (tool.kind === 'interaction') {
        return { ok: true, interaction: out, content: JSON.stringify({ interaction: out }) };
      }

      let content = JSON.stringify(out ?? null);
      if (content.length > MAX_RESULT_CHARS) {
        content = content.slice(0, MAX_RESULT_CHARS) + '...[truncated]';
      }
      return { ok: true, content };
    } catch (e) {
      if (!e.isValidation && !e.userMessage) console.error(`[tool:${name}]`, e);
      // Expected business errors (e.userMessage) are shown; internals are hidden.
      return { ok: false, content: JSON.stringify({ error: e.userMessage || (e.isValidation ? e.message : 'Tool failed') }) };
    }
  }
}

module.exports = { ToolRegistry, validateArgs };
