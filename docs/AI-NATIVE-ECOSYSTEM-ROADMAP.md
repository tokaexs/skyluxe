# SkyLuxe AI-native ecosystem roadmap

Status: Phase 0 repository audit consolidated on 2026-11-19. This is a staged delivery plan, not a claim that proposed integrations or models already exist. The detailed implementation and data evidence remain in [AI-ML-IMPLEMENTATION-AUDIT.md](./AI-ML-IMPLEMENTATION-AUDIT.md) and [AGENT-CAPABILITY-STATUS.md](./AGENT-CAPABILITY-STATUS.md).

## Current architecture and findings

| Domain | Current owner and implementation | Readiness / constraint |
|---|---|---|
| Customer product | Next.js 16 / React / TypeScript in `frontend/` | Existing member UI and routes should remain the product surface. |
| Operational API and records | Express in `server.js`; MongoDB/Mongoose in `models/` | Continue to own users, fleet, flights, bookings, payments, memberships, and concierge requests. Preserve current API contracts and authorization. |
| Agent layer | `agents/` registry, intent router, scoped tools, provider abstraction, and owner-scoped per-chat workflow records | Lightweight step/tool checkpoints and approval status are persisted. This is not yet a restartable multi-agent workflow engine; keep the current registry unless a measured workflow need justifies migration. |
| Executive intelligence | `routes/aris.js`, ARIS models and dashboard | Admin-gated observed aggregates; unsupported predictive outputs and synthetic data are suppressed. Current user model has only `user` and `admin` roles. |
| ML foundation | `ml-service/` FastAPI, MongoDB-backed dataset audit and lifecycle metadata, Celery/Redis jobs | Phase 1 foundation exists. The capability datasets currently contain zero eligible rows; all proposed models remain non-deployable. No training is authorized by readiness. |
| SQL infrastructure | `skyluxe-backend/` has a separate PostgreSQL/Alembic/SQLAlchemy/Celery scaffold and compose file | It is distinct from the active Express API and current ML service. Reuse requires a clear service boundary and secret-safe configuration; do not create dual authoritative writes. |
| Other legacy services | Root Flask `app.py`, `backend/`, separate SQL service | Deployment purpose and ownership are unclear. Do not route product traffic through them until the deployment topology is verified. |
| External providers | SerpApi itinerary and commercial-flight search paths; local smoke checks succeeded | Google Flights/Hotels/Maps responses are snapshots, not confirmed bookings or inventory. No verified aviation tracking, weather, NOTAM, charter availability, or live aircraft operations provider is integrated. |
| Knowledge/RAG | ORACLE initial slice runs against a dedicated PostgreSQL/pgvector database; current index has six admin-only references and lexical retrieval | Embeddings and generated answers are disabled until a provider/data-transfer decision is made. Operator-approved procedures and aircraft manuals still need owners, access labels, and update rules before broader ingestion. |

### Data and security gates

- The 2026-11-16 MongoDB audit found operational records, but their production provenance and consent/legal basis are unverified. No event-based training records qualify; generated candidate datasets were empty.
- Do not train, deploy, expose predictions, or manufacture performance metrics until the separate Phase 2 data-readiness review establishes consent, provenance, labels, temporal coverage, baselines, and promotion criteria.
- Booking/passenger document fields are sensitive and are excluded from general intelligence features. Customer-level tools must remain caller-scoped or admin-authorized and minimize returned fields.
- The repo includes multiple environment templates and compose stacks. Never copy real secrets into documentation. The root compose file contains a development-style JWT placeholder; production deployment must supply a secret through its deployment secret store and must not use that placeholder.
- The local SerpApi key worked for direct smoke searches on 2026-11-19. This does not establish deployed credentials, continued quota, or future provider results.

## Delivery phases and acceptance gates

### Phase 0 — Repository audit and roadmap: complete

Deliverables are this architecture map, the authoritative implementation/data audit, and the capability inventory. The audit is read-only with respect to application records and avoids displaying credentials. Existing work is uncommitted; preserve all unrelated changes.

### Phase 1 — Intelligence infrastructure and data foundation: substantially implemented

Existing work includes consent-aware analytics events, MongoDB schemas and deduplication, data audit/export tooling, reusable feature modules, a protected FastAPI ML service, Celery/Redis hooks, model lifecycle metadata, and protected Node proxies. No models are trained. Remaining work is operational hardening and periodic data-quality review, not another parallel event or ML stack.

Acceptance gate: endpoint/auth tests pass; dataset audit is reproducible; customer records remain scoped; model status stays `insufficient_data` until genuine qualified data exists.

### Phase 2 — ORACLE knowledge service: initial slice implemented; production acceptance pending

1. Define source ownership and document access classes; begin with approved, non-customer project/policy documents.
2. Select one PostgreSQL owner and connection contract. First determine whether the existing `skyluxe-backend` SQL service is supported operationally; do not silently dual-write from Node and Python.
3. Add migrations for document metadata, versions, chunks, access labels, ingestion jobs, and pgvector embeddings only after the database boundary is agreed in code and configuration.
4. Build safe text/PDF/Markdown ingestion, type and size validation, hashing/deduplication, extraction status, deletion, and re-indexing. OCR and DOCX/CSV can follow when real source documents require them.
5. Add hybrid full-text/vector retrieval with source/section citations and permission filters. Embeddings and LLM calls remain provider-configured; without a configured provider, indexing/search reports the missing capability instead of using placeholder vectors.
6. Add prompt-injection handling for retrieved content and evaluation fixtures based on approved documents. Measure citation correctness and retrieval quality before connecting answers to Cortex.

Initial slice includes the dedicated `oracle` schema, versioned document/chunk storage, supported text/PDF/DOCX/CSV/JSON extraction, keyword retrieval with pgvector-ready hybrid search, deletion, Node role checks, a Next.js route proxy, an administrator Knowledge Center, and scoped Cortex retrieval tools. Local PostgreSQL 16 with pgvector 0.8.7 is configured; six admin-only references (73 current-version chunks), including an OEM public-specification summary, are indexed. Live retrieval returned evidence and citations, and `/ask` correctly returned `not_configured` without generating an answer. A 15-query manually labeled diagnostic reports 15/15 expected-source hits in the top three; this is only a smoke set, not production-quality evidence. Upload scanning uses ClamAV's INSTREAM protocol and fails closed. ClamAV 1.5.5 runs as a user service bound to loopback; a user LaunchAgent refreshes signatures every 12 hours and notifies the daemon to reload. The corpus contains public type-level OEM specifications but no operator-approved operating policies or aircraft manuals. Embeddings and answer generation remain disabled until a provider/data-transfer decision is made. Production acceptance remains open pending operator-approved sources and broader retrieval evaluation. OCR and cross-encoder reranking are deferred.

Acceptance gate: real approved documents can be ingested, deleted, and retrieved with accurate citations; cross-user or cross-role retrieval tests pass; no answer is emitted as source-backed when retrieval has insufficient evidence.

### Phase 3 — Cortex workflow orchestration (initial execution tracking implemented)

1. Inventory every registered agent/tool against authorization, schemas, data scope, failure behavior, and approval requirements.
2. **Initial slice:** persist owner-scoped chat execution runs, bounded step/tool checkpoints, 120-second deadlines, disconnect cancellation, and links to existing approval checkpoints. This is per-turn tracking, not replayable graph state.
3. Add durable workflow records, timeouts, cancellation, retries, and approval checkpoints to the existing orchestrator. The current slice still needs restartable replay and explicit retry semantics.
4. Add multi-agent delegation only for concrete tasks such as itinerary coordination and executive investigations; include verification of tool evidence before response.
5. Evaluate LangGraph against the current registry/custom router with one representative workflow. Adopt it only if checkpointing and state management materially reduce custom code without duplicating the tool layer.

Acceptance gate: end-to-end traces show validated tool calls, scoped identity, checkpoint/resume behavior, and human approval for consequential operations. See [workflow tracking design](./AGENT-WORKFLOW-ORCHESTRATION.md).

### Phase 4 — Genuine provider adapters

1. Define normalized adapters, attribution, timestamps, cache/freshness limits, quotas, and failure states.
2. Prioritize a single actual flight-status/aviation provider only after commercial access, licensing, credentials, and account behavior are verified.
3. Keep flight tracking, aircraft positioning, charter availability, and booking inventory as distinct claims. Do not infer one from another.

Acceptance gate: provider-backed results can be traced to their source and retrieval time; stale/unavailable states are visible and never replaced with simulated data.

### Phase 5 — Predictive ML readiness and selective training

1. Re-run consent/provenance audits and define labels for each capability.
2. Select one model only when its data passes quality and sample sufficiency checks; establish a non-ML baseline and temporal evaluation split.
3. Track experiment, dataset fingerprint, artifact, metrics, and approval. Train only after the readiness review and explicit training policy allow it.
4. Deploy behind lifecycle controls and a safe heuristic/observed-data fallback. Monitor drift only when production labels and monitoring ownership exist.

Acceptance gate: genuine data, reproducible training, baseline comparison, independent evaluation, documented limitations, and explicit deployment approval. Until then statuses remain `insufficient_data` or `not_trained`.

### Phase 6 — Governance, observability, and operations

Add OpenTelemetry traces across Node/Python/provider calls first. Add model/agent dashboards only for real events and measurements. Select MLflow, LangSmith, Prometheus/Grafana, or Evidently when a concrete lifecycle/operations need exists; avoid multiple overlapping systems without an owner.

Acceptance gate: dashboards show measured data with freshness and source; access is role-scoped; runbooks cover provider failure, job retries, model rollback, data deletion, and incident review.

## Explicitly deferred

- The 52 named agent roles are a capability catalog, not a target of 52 continuously running agents. Implement a role only when it has a distinct responsibility and connected, authorized tools.
- GraphRAG, knowledge graphs, voice, autonomous outbound email, Kafka/Redpanda, broad provider integrations, and deep learning are deferred until a verified use case, source, owner, and acceptance measure exist.
- Customer segmentation, CLV, churn, pricing prediction, demand forecasting, delay prediction, profitability, fraud, and maintenance models are not available without genuine qualified labels and data.
- No itinerary or commercial search result is a booking or a confirmed service reservation.
