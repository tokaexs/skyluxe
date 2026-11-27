const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const requireAuth = require('../middleware/requireAuth');
const { callOracle } = require('../lib/oracleClient');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const uploadOne = (req, res, next) => upload.single('file')(req, res, error => {
  if (!error) return next();
  const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  return res.status(status).json({ message: status === 413 ? 'Documents must be 10 MB or smaller.' : 'The document upload could not be read.' });
});
const adminOnly = (req, res, next) => req.user?.role === 'admin'
  ? next()
  : res.status(403).json({ message: 'Administrator access is required.' });

router.use(requireAuth);
router.use(rateLimit({ windowMs: 60_000, max: 20, standardHeaders: true, legacyHeaders: false }));

router.get('/health', adminOnly, async (_req, res) => {
  const result = await callOracle('GET', '/health');
  return res.status(result.status).json(result.body);
});

router.post('/migrate', adminOnly, async (_req, res) => {
  const result = await callOracle('POST', '/migrate', { body: JSON.stringify({}), headers: { 'Content-Type': 'application/json' } });
  return res.status(result.status).json(result.body);
});

router.get('/documents', adminOnly, async (_req, res) => {
  const result = await callOracle('GET', '/documents?include_admin=true');
  return res.status(result.status).json(result.body);
});

router.post('/documents', adminOnly, uploadOne, async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'Choose a document to upload.' });
  const allowed = new Set(['.pdf', '.docx', '.txt', '.md', '.csv', '.json']);
  const ext = require('path').extname(req.file.originalname).toLowerCase();
  if (!allowed.has(ext)) return res.status(400).json({ message: 'Supported document types are PDF, DOCX, TXT, Markdown, CSV, and JSON.' });
  const title = String(req.body?.title || req.file.originalname).trim().slice(0, 240);
  const sourceKey = String(req.body?.sourceKey || req.file.originalname).trim().slice(0, 200);
  const scope = req.body?.accessScope === 'public' ? 'public' : 'admin';
  const form = new FormData();
  form.set('file', new Blob([req.file.buffer], { type: req.file.mimetype || 'application/octet-stream' }), req.file.originalname);
  form.set('title', title || req.file.originalname);
  form.set('source_key', sourceKey || req.file.originalname);
  form.set('access_scope', scope);
  form.set('created_by', String(req.user._id || req.user.id));
  const result = await callOracle('POST', '/documents', { body: form, timeoutMs: 90_000 });
  return res.status(result.status).json(result.body);
});

router.delete('/documents/:documentId', adminOnly, async (req, res) => {
  if (!/^[a-f\d-]{36}$/i.test(req.params.documentId)) return res.status(400).json({ message: 'Invalid document ID.' });
  const result = await callOracle('DELETE', `/documents/${encodeURIComponent(req.params.documentId)}`);
  return res.status(result.status).json(result.body);
});

function validKnowledgeQuery(req, res, next) {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  if (query.length < 2 || query.length > 500) return res.status(400).json({ message: 'Search query must be 2–500 characters.' });
  req.knowledgeQuery = query;
  next();
}

function forwardKnowledgeQuery(path) {
  return async (req, res) => {
  const requestedLimit = Number(req.body?.limit);
  const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(10, requestedLimit)) : 6;
  const payload = JSON.stringify({ query: req.knowledgeQuery, limit, include_admin: req.user.role === 'admin' });
  const result = await callOracle('POST', path, { body: payload, headers: { 'Content-Type': 'application/json' }, timeoutMs: 45_000 });
  return res.status(result.status).json(result.body);
  };
}

router.post('/search', validKnowledgeQuery, forwardKnowledgeQuery('/search'));
router.post('/ask', validKnowledgeQuery, forwardKnowledgeQuery('/ask'));

module.exports = router;
