const express = require('express');
const rateLimit = require('express-rate-limit');
const requireAuth = require('../middleware/requireAuth');

const router = express.Router();
const MODEL_NAMES = new Set([
  'aircraft_recommendation',
  'charter_pricing',
  'demand_forecasting',
  'customer_intelligence',
  'aircraft_suitability_classifier'
]);
const PREDICTION_INPUT_FIELDS = {
  aircraft_recommendation: new Set(['passengers', 'minimumRangeNm', 'budget', 'purpose', 'range', 'capacity', 'range_nm', 'hourly_rate', 'aircraft_class', 'capacity_surplus']),
  charter_pricing: new Set(['aircraft_model', 'route_distance_nm', 'flight_duration_hours', 'passengers', 'booking_lead_days', 'departure_month', 'departure_weekday']),
  demand_forecasting: new Set(['origin', 'destination', 'date', 'weekday', 'month', 'lag_1_day', 'lag_7_days', 'rolling_7_days', 'history_days_before_target']),
  customer_intelligence: new Set(['recency_days', 'completed_payment_count', 'observed_paid_value', 'booking_count'])
};

const adminOnly = (req, res, next) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ message: 'Administrator access is required.' });
  next();
};

router.use(requireAuth, adminOnly);
router.use(rateLimit({ windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false }));

const serviceConfig = () => {
  const baseUrl = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8010').replace(/\/+$/, '');
  const token = process.env.ML_SERVICE_TOKEN;
  if (!token) return null;
  return { baseUrl, token };
};

async function callMlService(method, path, body, timeoutMs = 15_000) {
  const config = serviceConfig();
  if (!config) return { status: 503, data: { message: 'ML service authentication is not configured.' } };
  try {
    const response = await fetch(`${config.baseUrl}${path}`, {
      method,
      headers: {
        'X-ML-Service-Token': config.token,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs)
    });
    const data = await response.json().catch(() => ({ message: 'ML service returned an invalid response.' }));
    return { status: response.status, data };
  } catch (_error) {
    return { status: 503, data: { message: 'ML service is unavailable.' } };
  }
}

const relay = (res, result) => res.status(result.status).json(result.data);
const validModel = (req, res, next) => {
  if (!MODEL_NAMES.has(req.params.modelName)) return res.status(404).json({ message: 'Unknown model.' });
  next();
};

router.get('/status', async (_req, res) => {
  const [health, models] = await Promise.all([
    callMlService('GET', '/internal/v1/health'),
    callMlService('GET', '/internal/v1/models')
  ]);
  if (health.status >= 400) return relay(res, health);
  return res.json({ ...health.data, models: models.data.models || [] });
});

router.get('/datasets/audit', async (_req, res) =>
  relay(res, await callMlService('GET', '/internal/v1/datasets/audit', undefined, 60_000))
);

router.post('/ingestion/audit', async (_req, res) =>
  relay(res, await callMlService('POST', '/internal/v1/ingestion/audit', {}, 10_000))
);

router.get('/jobs/:jobId', async (req, res) => {
  if (!/^[a-f0-9-]{36}$/i.test(req.params.jobId)) return res.status(400).json({ message: 'Invalid job ID.' });
  return relay(res, await callMlService('GET', `/internal/v1/jobs/${encodeURIComponent(req.params.jobId)}`));
});

router.post('/models/:modelName/train', validModel, async (req, res) => {
  if (req.params.modelName === 'aircraft_suitability_classifier') {
    return res.status(409).json({ status: 'trained_synthetic_prototype', message: 'This model is an experimental synthetic-data prototype. Use the documented local training command; it cannot be deployed as production ML.' });
  }
  const datasetVersion = req.body?.datasetVersion;
  if (datasetVersion !== undefined && (typeof datasetVersion !== 'string' || !/^[a-f0-9]{16}$/.test(datasetVersion))) {
    return res.status(400).json({ message: 'Invalid dataset version.' });
  }
  return relay(res, await callMlService('POST', `/internal/v1/models/${req.params.modelName}/train`, {
    dataset_version: datasetVersion,
    requested_by: String(req.user._id)
  }, 60_000));
});

router.post('/models/:modelName/deploy', validModel, async (req, res) => {
  if (req.params.modelName === 'aircraft_suitability_classifier') {
    return res.status(409).json({ message: 'A synthetic prototype cannot be marked as production deployed.' });
  }
  const version = req.body?.version;
  if (typeof version !== 'string' || version.length > 80) return res.status(400).json({ message: 'A valid model version is required.' });
  return relay(res, await callMlService('POST', `/internal/v1/models/${req.params.modelName}/deploy`, { version }));
});

router.post('/models/:modelName/deprecate', validModel, async (req, res) =>
  relay(res, await callMlService('POST', `/internal/v1/models/${req.params.modelName}/deprecate`, {}))
);

router.post('/predict/:modelName', validModel, async (req, res) => {
  if (req.params.modelName === 'aircraft_suitability_classifier') {
    return res.status(400).json({ message: 'Use the authenticated Aircraft Advisor suitability integration for experimental predictions.' });
  }
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ message: 'Prediction input must be an object.' });
  }
  const allowed = PREDICTION_INPUT_FIELDS[req.params.modelName];
  const entries = Object.entries(req.body);
  if (entries.length === 0 || entries.some(([key, value]) =>
    !allowed.has(key) ||
    !['string', 'number', 'boolean'].includes(typeof value) ||
    (typeof value === 'string' && value.length > 120) ||
    (typeof value === 'number' && !Number.isFinite(value))
  )) {
    return res.status(400).json({ message: 'Prediction input contains unsupported or invalid feature fields.' });
  }
  return relay(res, await callMlService('POST', `/internal/v1/predict/${req.params.modelName}`, req.body));
});

module.exports = router;
