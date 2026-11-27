jest.mock('../../lib/oracleClient', () => ({ callOracle: jest.fn() }));

const { callOracle } = require('../../lib/oracleClient');
const tool = require('../../agents/tools/knowledge')[0];
const { verifyKnowledgeResult } = require('../../agents/core/verification');
const { BaseAgent } = require('../../agents/core/BaseAgent');
const { ToolRegistry } = require('../../agents/core/toolRegistry');

beforeEach(() => jest.clearAllMocks());

test('knowledge agent calls grounded /ask and returns only provider-validated citations', async () => {
  callOracle.mockResolvedValue({ status: 200, body: {
    status: 'grounded', answer: 'Executive members receive lounge access.', retrieval: 'keyword_only',
    citations: [{ chunk_id: 'chunk-1', citation: { title: 'Membership Guide', source_key: 'membership-guide', version: 2 }, page: 3, section: 'Executive' }],
    evidence: [{ chunk_id: 'chunk-1', citation: { title: 'Membership Guide', source_key: 'membership-guide', version: 2 }, text: 'Executive members receive lounge access.', page: 3, section: 'Executive' }]
  } });
  const result = await tool.run({ query: 'What lounge access is listed?' }, { role: 'user' });
  expect(callOracle).toHaveBeenCalledWith('POST', '/ask', expect.objectContaining({
    body: expect.stringContaining('What lounge access is listed?')
  }));
  expect(result.status).toBe('grounded');
  expect(result.citations).toEqual([expect.objectContaining({ chunkId: 'chunk-1', title: 'Membership Guide', page: 3 })]);
  expect(verifyKnowledgeResult(result).status).toBe('verified');
});

test('knowledge agent preserves precise missing-provider status without inventing an answer', async () => {
  callOracle.mockResolvedValue({ status: 200, body: {
    status: 'not_configured', answer: null, message: 'Answer generation is not configured: ORACLE_LLM_API_KEY.',
    missing_configuration: ['ORACLE_LLM_API_KEY'], evidence: [], citations: []
  } });
  const result = await tool.run({ query: 'What is the policy?' }, { role: 'user' });
  expect(result.status).toBe('not_configured');
  expect(result.answer).toBeNull();
  expect(result.message).toContain('ORACLE_LLM_API_KEY');
  expect(verifyKnowledgeResult(result).status).toBe('rejected');
});

test('knowledge verifier rejects a citation that does not resolve to retrieved evidence', () => {
  const result = verifyKnowledgeResult({
    status: 'grounded', answer: 'Grounded answer.',
    evidence: [{ chunkId: 'real', title: 'Actual', sourceKey: 'a', version: 1 }],
    citations: [{ chunkId: 'invented', title: 'Fabricated', sourceKey: 'x', version: 1 }]
  });
  expect(result.status).toBe('rejected');
  expect(result.citations).toEqual([]);
});

test('support agent returns verified ORACLE text directly with resolved source references', async () => {
  const registry = new ToolRegistry().register({
    ...tool, run: async () => ({
      status: 'grounded', answer: 'Executive members receive lounge access.',
      citations: [{ chunkId: 'chunk-1', title: 'Membership Guide', sourceKey: 'guide', version: 2, page: 3 }],
      evidence: [{ chunkId: 'chunk-1', title: 'Membership Guide', sourceKey: 'guide', version: 2, page: 3, excerpt: 'Executive members receive lounge access.' }]
    })
  });
  const llm = { chat: jest.fn(async () => ({ role: 'assistant', content: null, tool_calls: [{ id: 'call-1', function: { name: 'search_oracle_knowledge', arguments: '{"query":"lounge access"}' } }] })) };
  const agent = new BaseAgent({ name: 'support_policy', systemPrompt: async () => 'policy', toolNames: ['search_oracle_knowledge'], registry, llm });
  const workflowEvents = [];
  const result = await agent.run({ message: 'What lounge access is listed?', ctx: { role: 'user', userId: 'u1' }, onWorkflowEvent: async event => workflowEvents.push(event) });
  expect(result.verification.status).toBe('verified');
  expect(result.reply).toContain('Sources: Membership Guide (v2, p. 3)');
  expect(result.providerGenerated).toBe(true);
  expect(llm.chat).toHaveBeenCalledTimes(1);
  expect(workflowEvents.some(event => event.type === 'verification')).toBe(true);
});

test('support agent reports missing answer-provider configuration without generating policy', async () => {
  const registry = new ToolRegistry().register({ ...tool, run: async () => ({
    status: 'not_configured', answer: null, citations: [], evidence: [],
    message: 'Answer generation is not configured: ORACLE_LLM_API_KEY, ORACLE_LLM_MODEL.'
  }) });
  const llm = { chat: jest.fn(async () => ({ role: 'assistant', content: null, tool_calls: [{ id: 'call-1', function: { name: 'search_oracle_knowledge', arguments: '{"query":"policy"}' } }] })) };
  const agent = new BaseAgent({ name: 'support_policy', systemPrompt: async () => 'policy', toolNames: ['search_oracle_knowledge'], registry, llm });
  const result = await agent.run({ message: 'What is policy?', ctx: { role: 'user', userId: 'u1' } });
  expect(result.reply).toContain('ORACLE_LLM_API_KEY');
  expect(result.verification.status).toBe('rejected');
  expect(result.providerGenerated).toBe(false);
  expect(llm.chat).toHaveBeenCalledTimes(1);
});
