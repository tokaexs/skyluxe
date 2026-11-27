const mongoose = require('mongoose');

const toolCheckpointSchema = new mongoose.Schema({
  step: { type: Number, required: true, min: 1 },
  tool: { type: String, required: true, maxlength: 100 },
  ok: { type: Boolean, required: true },
  durationMs: { type: Number, required: true, min: 0 },
  createdAt: { type: Date, default: Date.now }
}, { _id: false });

const executionStepSchema = new mongoose.Schema({
  id: { type: String, required: true, maxlength: 80 },
  agent: { type: String, required: true, maxlength: 80 },
  tool: { type: String, required: true, maxlength: 100 },
  status: { type: String, enum: ['queued', 'running', 'completed', 'failed', 'skipped', 'waiting_approval'], required: true },
  startedAt: Date,
  finishedAt: Date,
  durationMs: { type: Number, min: 0 },
  resultSummary: { type: String, maxlength: 500 },
  error: { type: String, maxlength: 160 }
}, { _id: false });

const verificationSchema = new mongoose.Schema({
  status: { type: String, enum: ['verified', 'partially_verified', 'rejected'] },
  checkedAt: Date,
  findings: { type: [String], default: [] },
  availability: { type: String, enum: ['verified', 'unverified', 'not_checked'] },
  pricing: { type: String, enum: ['verified', 'unverified', 'listed_rate_verified_total_unavailable', 'not_checked'] },
  responseStatus: { type: String, enum: ['verified', 'deterministic', 'rejected_provider_fallback'] }
}, { _id: false });

const agentWorkflowRunSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
  agent: { type: String, required: true, maxlength: 80 },
  status: {
    type: String,
    enum: ['running', 'waiting_user', 'waiting_approval', 'completed', 'failed', 'cancelled', 'timed_out'],
    required: true,
    index: true
  },
  currentStep: { type: Number, default: 0, min: 0 },
  pendingApprovalCount: { type: Number, default: 0, min: 0 },
  toolCheckpoints: { type: [toolCheckpointSchema], default: [] },
  intent: { type: String, maxlength: 80 },
  selectedAgents: { type: [String], default: [] },
  executionSteps: { type: [executionStepSchema], default: [] },
  verification: { type: verificationSchema },
  finalResponse: { type: String, maxlength: 5000 },
  providerGenerated: { type: Boolean },
  failureCode: { type: String, maxlength: 80 },
  startedAt: { type: Date, required: true },
  lastCheckpointAt: { type: Date, required: true },
  finishedAt: { type: Date },
  expiresAt: { type: Date, required: true }
}, { timestamps: true, minimize: false });

agentWorkflowRunSchema.index({ conversation: 1, user: 1, createdAt: -1 });
agentWorkflowRunSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.AgentWorkflowRun
  || mongoose.model('AgentWorkflowRun', agentWorkflowRunSchema);
