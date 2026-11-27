const express = require('express');
const request = require('supertest');

jest.mock('../models/Fleet', () => ({ find: jest.fn(), findById: jest.fn() }));
jest.mock('../middleware/requireAuth', () => (req, _res, next) => {
  req.user = { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', role: 'user' };
  next();
});
jest.mock('../middleware/optionalAuth', () => (_req, _res, next) => next());
jest.mock('../lib/analytics', () => ({ trackEvent: jest.fn(async () => {}) }));

const Fleet = require('../models/Fleet');
const jetsRouter = require('../routes/jets');

const fleetRecord = {
  _id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  model: 'Test Super Midsize',
  range: '4,018 nm',
  speed: 'Mach 0.83',
  capacity: 9,
  hourlyRate: 7500,
  classType: 'Super Midsize Jet',
  description: 'Current fleet record',
  imageUrl: '/test.jpg',
  amenities: [],
};

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/jets', jetsRouter);
  return app;
}

describe('AETHER aircraft suitability member proxy', () => {
  const originalFetch = global.fetch;
  const originalUrl = process.env.ML_SERVICE_URL;
  const originalToken = process.env.ML_SERVICE_TOKEN;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ML_SERVICE_URL = 'http://ml.internal:8010';
    process.env.ML_SERVICE_TOKEN = 'private-test-token';
    Fleet.findById.mockReturnValue({ lean: async () => fleetRecord });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.ML_SERVICE_URL;
    else process.env.ML_SERVICE_URL = originalUrl;
    if (originalToken === undefined) delete process.env.ML_SERVICE_TOKEN;
    else process.env.ML_SERVICE_TOKEN = originalToken;
  });

  test('reloads real fleet specifications and keeps the ML service token server-side', async () => {
    global.fetch = jest.fn(async (_url, options) => ({
      ok: true,
      status: 200,
      json: async () => ({ model: 'aircraft_suitability_classifier', model_status: 'trained_synthetic_prototype', dataset_type: 'synthetic', prediction: 'suitable', class_probabilities: { suitable: 0.8, conditionally_suitable: 0.15, unsuitable: 0.05 } }),
    }));

    const response = await request(makeApp()).post('/api/v1/jets/suitability/predict').send({
      aircraftId: fleetRecord._id,
      passengers: 8,
      requiredRangeKm: 4500,
      maxHourlyBudgetUsd: 12000,
      aircraft: { capacity: 999, hourly_rate_usd: 1 },
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ aircraftName: fleetRecord.model, dataset_type: 'synthetic' });
    expect(Fleet.findById).toHaveBeenCalledWith(fleetRecord._id);
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe('http://ml.internal:8010/internal/v1/models/aircraft-suitability/predict');
    expect(options.headers['X-ML-Service-Token']).toBe('private-test-token');
    const sent = JSON.parse(options.body);
    expect(sent.request).toMatchObject({ passengers: 8, required_range_km: 4500, max_hourly_budget_usd: 12000 });
    expect(sent.aircraft).toMatchObject({ capacity: 9, range_km: 7441.336, hourly_rate_usd: 7500, category: 'Super Midsize Jet' });
    expect(sent.aircraft.speed_kmh).toBeCloseTo(0.83 * 1225.044);
    expect(sent.aircraft.capacity).not.toBe(999);
  });

  test('preserves the existing deterministic recommendation response contract', async () => {
    const query = { lean: jest.fn().mockResolvedValue([fleetRecord]) };
    Fleet.find.mockReturnValue(query);
    const response = await request(makeApp()).post('/api/v1/jets/recommend').send({
      passengers: 8, range: 'mid', budget: 'standard', purpose: 'corp',
    });
    expect(response.status).toBe(200);
    expect(response.body.recommendations[0]).toMatchObject({ name: 'Test Super Midsize', slug: 'test-super-midsize', passengers: 9, hourlyRate: 7500 });
    expect(response.body.scoringMethod).toContain('heuristic fit score');
  });

  test('reports missing model service as unavailable without fake prediction data', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 503, json: async () => ({ detail: 'artifact missing' }) }));
    const response = await request(makeApp()).post('/api/v1/jets/suitability/predict').send({
      aircraftId: fleetRecord._id, passengers: 8, requiredRangeKm: 4500,
    });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ message: 'The experimental model is not available right now.' });
    expect(response.body.prediction).toBeUndefined();
  });
});
