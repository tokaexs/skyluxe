/**
 * Thin OpenRouter client. Lazy so that requiring this file never needs
 * an API key (tests, scripts). The model is configurable via AI_MODEL.
 */
const DEFAULT_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';

let client = null;

const getClient = () => {
  if (!process.env.OPENROUTER_API_KEY) {
    const err = new Error('OPENROUTER_API_KEY is not configured');
    err.code = 'AI_NOT_CONFIGURED';
    throw err;
  }
  if (!client) {
    const OpenAI = require('openai');
    client = new OpenAI({
      // Override for gateways / local test doubles; defaults to OpenRouter.
      baseURL: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
      apiKey: process.env.OPENROUTER_API_KEY,
      defaultHeaders: {
        'HTTP-Referer': process.env.AI_REFERER || 'http://localhost:5000',
        'X-Title': 'Skyluxe AI'
      }
    });
  }
  return client;
};

/**
 * @param {{messages:Array, tools?:Array, temperature?:number, timeoutMs?:number, signal?:AbortSignal}} opts
 * @returns {Promise<{role:string, content:string|null, tool_calls?:Array}>} assistant message
 */
async function chat({ messages, tools, temperature = 0.4, timeoutMs = 30000, signal }) {
  const body = {
    model: process.env.AI_MODEL || DEFAULT_MODEL,
    messages,
    temperature,
    stream: false
  };
  if (Array.isArray(tools) && tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }

  const res = await getClient().chat.completions.create(body, { timeout: timeoutMs, signal });
  const msg = res?.choices?.[0]?.message;
  if (!msg) {
    const err = new Error('LLM returned no message');
    err.code = 'AI_EMPTY_RESPONSE';
    throw err;
  }
  return msg;
}

module.exports = { chat, DEFAULT_MODEL };
