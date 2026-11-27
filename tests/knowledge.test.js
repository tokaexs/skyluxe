jest.mock('../middleware/requireAuth', () => (req, _res, next) => {
  req.user = { id: 'user-123', _id: 'user-123', role: req.get('x-test-role') || 'user' };
  next();
});

const express = require('express');
const request = require('supertest');
const knowledgeRouter = require('../routes/knowledge');

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/knowledge', knowledgeRouter);
  return app;
}

describe('ORACLE knowledge API authorization', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.ML_SERVICE_TOKEN;
    delete process.env.ORACLE_SERVICE_URL;
  });

  test('members cannot list or upload documents', async () => {
    const app = makeApp();
    const list = await request(app).get('/knowledge/documents');
    const upload = await request(app).post('/knowledge/documents');
    expect(list.status).toBe(403);
    expect(upload.status).toBe(403);
  });

  test('search permission scope comes from the verified role, not request JSON', async () => {
    process.env.ML_SERVICE_TOKEN = 'test-only-service-token';
    global.fetch = jest.fn(async (_url, options) => new Response(JSON.stringify({ results: [], retrieval: 'keyword_only' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    const app = makeApp();

    const response = await request(app).post('/knowledge/search').send({ query: 'cancellation policy', include_admin: true });

    expect(response.status).toBe(200);
    const forwarded = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(forwarded.include_admin).toBe(false);
  });

  test('administrator document requests are forwarded with the internal token', async () => {
    process.env.ML_SERVICE_TOKEN = 'test-only-service-token';
    global.fetch = jest.fn(async () => new Response(JSON.stringify({ documents: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    const app = makeApp();

    const response = await request(app).get('/knowledge/documents').set('x-test-role', 'admin');

    expect(response.status).toBe(200);
    expect(global.fetch.mock.calls[0][1].headers['X-ML-Service-Token']).toBe('test-only-service-token');
  });

  test('agent knowledge tool derives document scope from its authenticated context', async () => {
    process.env.ML_SERVICE_TOKEN = 'test-only-service-token';
    global.fetch = jest.fn(async (_url, options) => new Response(JSON.stringify({ results: [], retrieval: 'keyword_only' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    const knowledgeTool = require('../agents/tools/knowledge')[0];

    await knowledgeTool.run({ query: 'aircraft cabin' }, { role: 'user' });
    await knowledgeTool.run({ query: 'aircraft cabin' }, { role: 'admin' });

    expect(JSON.parse(global.fetch.mock.calls[0][1].body).include_admin).toBe(false);
    expect(JSON.parse(global.fetch.mock.calls[1][1].body).include_admin).toBe(true);
  });
});
