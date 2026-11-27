const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const User = require('../models/User');

describe('ML service gateway authorization', () => {
  let user;
  let originalFetch;
  let originalServiceToken;

  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_URI);
  });

  beforeEach(() => {
    originalFetch = global.fetch;
    originalServiceToken = process.env.ML_SERVICE_TOKEN;
  });

  afterEach(async () => {
    if (user) await User.deleteOne({ _id: user._id });
    user = null;
    global.fetch = originalFetch;
    if (originalServiceToken === undefined) delete process.env.ML_SERVICE_TOKEN;
    else process.env.ML_SERVICE_TOKEN = originalServiceToken;
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  test('rejects unauthenticated and ordinary users before contacting the ML service', async () => {
    global.fetch = jest.fn();
    const unauthenticated = await request(app).get('/api/v1/ml/status');
    expect(unauthenticated.status).toBe(401);

    user = await User.create({ firstName: 'ML', lastName: 'User', email: `ml-user-${Date.now()}@example.test`, password: 'password123', role: 'user' });
    const token = jwt.sign({ userId: String(user._id) }, process.env.JWT_SECRET);
    const denied = await request(app).get('/api/v1/ml/status').set('Authorization', `Bearer ${token}`);
    expect(denied.status).toBe(403);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('allows an authenticated admin to reach the internal service with the service token', async () => {
    user = await User.create({ firstName: 'ML', lastName: 'Admin', email: `ml-admin-${Date.now()}@example.test`, password: 'password123', role: 'admin' });
    const token = jwt.sign({ userId: String(user._id) }, process.env.JWT_SECRET);
    process.env.ML_SERVICE_TOKEN = 'test-only-service-token';
    global.fetch = jest.fn(async (url) => ({
      status: 200,
      json: async () => String(url).endsWith('/health')
        ? { service: 'skyluxe-ml-service', status: 'healthy' }
        : { models: [] }
    }));

    const response = await request(app).get('/api/v1/ml/status').set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(200);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch.mock.calls[0][1].headers['X-ML-Service-Token']).toBe('test-only-service-token');
  });
});
