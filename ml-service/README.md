# SkyLuxe ML service (Phase 1)

An internal FastAPI service for Python-owned AI agent routing and orchestration, stored-flight route optimization, MongoDB source audits, consent-filtered dataset generation, feature engineering, model lifecycle metadata, and the experimental AETHER aircraft suitability prototype. AETHER uses only explicitly synthetic data and does not change the existing Aircraft Advisor baseline.

The same service also exposes the initial ORACLE knowledge ingestion/retrieval API. Its documents and chunks live in a separately configured PostgreSQL `oracle` schema; this does not move or duplicate operational MongoDB records.

## Start locally

1. Use Python 3.9 or newer and install dependencies: `python -m pip install -r ml-service/requirements.txt`.
2. Copy `ml-service/.env.example` to a private environment file (or export the variables in it). Set `MONGODB_URI` to the same database used by the Node application, set `ML_DATABASE_NAME`, and set a long random `ML_SERVICE_TOKEN`. Never commit that value. The root `.env.example` contains matching Node-side names; do not replace a real environment file.
3. Start MongoDB and Redis. Redis is needed for background audit/training jobs; the read-only audit endpoint does not require a worker.
4. From `ml-service/`, run `uvicorn app.main:app --host 127.0.0.1 --port 8010`.
5. In another terminal, from `ml-service/`, run `celery -A app.jobs.celery_app.celery_app worker --loglevel=INFO`.

6. Configure `ORACLE_DATABASE_URL` to a dedicated PostgreSQL database and install the `pgvector` extension on that PostgreSQL server. Configure the same service token through Node's `ML_SERVICE_TOKEN`; configure a private ClamAV daemon with `ORACLE_CLAMD_HOST` and `ORACLE_CLAMD_PORT` before uploading anything. Uploads fail closed if the daemon is absent or unreachable. Configure `ORACLE_OPENAI_API_KEY` only if approved documents may be sent to OpenAI for embeddings. Run `POST /api/v1/knowledge/migrate` as an administrator to create the isolated `oracle` schema. If embeddings are not configured, documents remain searchable with PostgreSQL keyword search only.

Set `ML_SERVICE_URL=http://127.0.0.1:8010` and the same `ML_SERVICE_TOKEN` in the Node service. Node endpoints are mounted at `/api/v1/ml` and require a verified administrator session. The Python service accepts only the shared service token on `/internal/v1/*`; keep it bound to a private interface/network.

## Python agent runtime

All agent selection, role-aware routing, prompts, tool-call loops, and route-optimizer algorithms are implemented in `app/agents/` and run in FastAPI. Set `AGENT_PROVIDER_API_KEY` (or reuse root `OPENROUTER_API_KEY`), `AGENT_MODEL`, `AGENT_PROVIDER_BASE_URL`, and the matching `AGENT_NODE_API_URL`. Start the Python service and Node server together; the authenticated Node `/api/v1/ai/*` endpoints forward signed-in identity to Python using `ML_SERVICE_TOKEN`. The Python runtime calls existing Node operational tools over the private `/api/v1/ai/internal/agent-tools/*` bridge. Node retains MongoDB ownership and performs user-scoped data access and approval persistence; those files are integration handlers, not agent orchestration or ML model implementations.

The member chat agent endpoint is `POST /internal/v1/agents/chat`, the deterministic stored-schedule optimizer is `POST /internal/v1/agents/route-optimizer`, and the Python-owned catalog is `GET /internal/v1/agents/registry`. Each requires the shared service token. The admin ARIS page and agent directory also use the Python runtime/catalog. Provider/API failures do not switch execution back to a JavaScript agent runtime.

## Audit and dataset export

`GET /internal/v1/datasets/audit` returns source counts, date coverage, missing required fields, duplicate event keys, eligible event counts, candidate row counts, quality findings, dataset fingerprints, and blockers. It does not modify source records; it refreshes model readiness metadata. `POST /internal/v1/ingestion/audit` queues the same audit and returns a job ID. `python scripts/generate_datasets.py --output /path/to/private/audit` writes aggregate, PII-minimized candidate CSVs and JSON quality report; it never writes training artifacts or starts training. The script loads the root `.env` silently if present. Do not publish audit exports because they can reveal routes and customer aggregates.

Only explicitly consented records marked `trainingEligible` are eligible for event-based datasets. The audit reads the Mongoose collections `fleets`, `bookings`, `payments`, `flightsearches`, `users`, and `analyticsevents`. Legacy ARIS flight searches, bookings, payments, and events without consent provenance remain excluded. Customer features require current explicit analytics consent and omit raw user identifiers. There are no fabricated samples, labels, metrics, or fallback target values.

Dataset caveats: recommendation selections are weak labels and displayed-but-unselected aircraft are not reliable negatives; pricing rows require a matched completed charter booking/payment, keep paid price outside the input features, and have no operating-cost data; demand rows use only consented searches and temporal lags; customer intelligence has aggregate RFM features but no future CLV, churn, or propensity outcome label. Temporal split helpers keep future rows out of training features. Duplicate event IDs are measured; exact duplicate checks across operational collections are not currently claimed.

## Lifecycle and API

Model names: `aircraft_recommendation`, `charter_pricing`, `demand_forecasting`, `customer_intelligence`.

Statuses: `not_trained`, `insufficient_data`, `queued`, `training`, `trained`, `evaluation_failed`, `deployed`, `deprecated`. The registry stores model versions, dataset version, training timestamps, sample count, artifact path, trainer metadata, and evaluation history. Deployment requires an evaluated version in `trained` state. No model is deployed by default.

Node-side endpoints include `GET /api/v1/ml/status`, `GET /api/v1/ml/datasets/audit`, `POST /api/v1/ml/ingestion/audit`, `GET /api/v1/ml/jobs/:jobId`, `POST /api/v1/ml/models/:modelName/train`, deploy/deprecate endpoints, and prediction proxy. They require admin role. Prediction returns unavailable until an actual deployed model and inference adapter exist. Training is gated by explicit data readiness and `ML_TRAINING_APPROVED=true`; current policy keeps every dataset unready pending a separate Phase 2 review.

Capability-specific unfitted scikit-learn estimators live in `app/models/`: a weak-label aircraft-selection classifier, observed charter-price regressor, lag-feature demand regressor, and consent-filtered unsupervised RFM segmenter. The existing synthetic AETHER suitability classifier remains isolated under `app/aether/`. The only supplied synthetic dataset/artifact belongs to AETHER; it is not reused as pricing, demand, customer, or recommendation training data. The four operational estimators have no registered trainers, are not fitted or deployed, and remain blocked by the existing Phase 2 readiness policy and zero eligible real-data rows.

## Data schemas

`AnalyticsEvent` uses `eventId` (unique sparse index for legacy compatibility), `eventType`, normalized `eventCategory`, timestamp, optional verified `userId`, HMAC `sessionReference`, source, consent snapshot, training eligibility, and allowlisted `eventProperties`. The schema rejects unsupported properties and rejects training eligibility without explicit consent and a user reference. Legacy `metadata`, `ip`, and `userAgent` fields remain readable for backwards compatibility; new event writes do not populate IP or user agent. `User.privacy.analyticsConsent` defaults to false and stores the consent-change timestamp.

Event coverage: `flight_search`; `aircraft_recommendation_generated`, `aircraft_recommendation_viewed`, `aircraft_recommendation_selected`; `inquiry_submitted`, `inquiry_cancelled`; `booking_initiated`, `booking_completed`, `booking_cancelled`; `payment_completed`, `payment_failed`; `membership_purchased`, `membership_upgraded`, `membership_renewed`; `concierge_request_submitted`, `concierge_request_cancelled`, and `concierge_interaction`. Legacy event names normalize to these categories where applicable.

Candidate datasets contain feature/target rows only: recommendation rows use recommendation and aircraft IDs plus spec/request features and a selection weak label; charter pricing keeps `actual_paid_price` as a separate target from aircraft/date/passenger inputs; demand uses route/date aggregates, prior-day lags, and search-count target; customer intelligence uses identifier-free RFM aggregates and has no target label. Model registry documents are keyed uniquely by model name and contain lifecycle status, current version, version records, dataset audit/version, training metadata, and evaluation history. Job records use a unique job ID and retain status/timing/error type rather than raw customer data.

## Environment variables

| Variable | Used by | Purpose |
|---|---|---|
| `MONGODB_URI` | Node and Python | Existing MongoDB connection; keep private. |
| `ML_DATABASE_NAME` | Node and Python | Database containing app data and ML metadata. |
| `ML_SERVICE_URL` | Node | Private FastAPI base URL. |
| `ML_SERVICE_TOKEN` | Node and Python | Shared internal service authentication secret. |
| `ML_TRAINING_APPROVED` | Python | Explicit training gate; default is false. |
| `ML_ARTIFACT_DIR` | Python | Local artifact root for future trainers. |
| `CELERY_BROKER_URL` | Node template/Python | Redis broker URL. |
| `CELERY_RESULT_BACKEND` | Node template/Python | Redis result backend URL. |
| `AGENT_PROVIDER_BASE_URL` | Python | OpenAI-compatible agent provider endpoint. |
| `AGENT_PROVIDER_API_KEY` | Python | Agent provider credential; root `OPENROUTER_API_KEY` is also read as a fallback. |
| `AGENT_MODEL` | Python | Tool-calling model used by the agent runtime. |
| `AGENT_NODE_API_URL` | Python | Private Node API base URL for verified operational tool calls. |
| `AGENT_MAX_STEPS` | Python | Maximum sequential model/tool-call iterations per agent request. |
| `EVENT_SESSION_HASH_SECRET` | Node | HMAC key for consented session references; falls back to JWT secret when unset. |
| `ORACLE_DATABASE_URL` | Python | Dedicated PostgreSQL connection for the knowledge service; never point it at a database with conflicting operational ownership. |
| `ORACLE_CLAMD_HOST` | Python | Private ClamAV daemon host; required for ingestion. Blank disables uploads. |
| `ORACLE_CLAMD_PORT` | Python | ClamAV daemon port; defaults to 3310. |
| `ORACLE_CLAMD_TIMEOUT_SECONDS` | Python | Scanner connection and response timeout; defaults to 15 seconds. |
| `ORACLE_EMBEDDING_MODEL` | Python | Provider model name used to embed approved knowledge documents and queries. |
| `ORACLE_EMBEDDING_DIMENSIONS` | Python | Vector size; must match the selected provider model and remain stable after migration. |
| `ORACLE_MAX_DOCUMENT_BYTES` | Python | Document upload limit; default is 10 MiB. |
| `ORACLE_OPENAI_API_KEY` | Python | Optional embedding credential. Document content is sent to the provider only when explicitly configured. |
| `ORACLE_LLM_BASE_URL` | Python | Optional compatible chat-completions endpoint used for grounded answers. |
| `ORACLE_LLM_MODEL` | Python | Required model name when generated answers are enabled. |
| `ORACLE_LLM_API_KEY` | Python | Optional provider credential for answer generation. Retrieved excerpts and the query are sent only when explicitly configured. |
| `ORACLE_SERVICE_URL` | Node | Optional private FastAPI URL override; defaults to `ML_SERVICE_URL`. |

## MLflow decision

MLflow is deferred for the operational models because there are no qualified real-data runs to track. The synthetic AETHER prototype saves reproducible run metadata and model artifacts locally and records model-only metadata in the existing MongoDB registry when requested. Revisit MLflow when an approved production trainer, artifact storage, and operational owner exist.

## AETHER synthetic aircraft suitability prototype

The `aircraft_suitability_classifier` is a separately versioned, experimental prototype. It is trained only from reproducible synthetic aircraft/request pairs, with labels generated by transparent capacity, range-margin, budget, and optional category rules. It does not use customer, booking, payment, or operational Fleet rows. The dataset is class-balanced by rejection sampling; this changes synthetic prevalence and means returned class probabilities are not calibrated to real-world outcomes.

From `ml-service/`, install the updated requirements and run:

```bash
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
.venv/bin/python -m scripts.train_aircraft_suitability --rows 10000 --seed 42017 --register-mongo
```

The command writes the synthetic CSV and its metadata under `ml-service/data/synthetic/`, and a versioned estimator, model card, configuration, candidate comparison, metrics, confusion matrix and feature-importance report under `ml-service/artifacts/aircraft_suitability_classifier/1.0.0/`. It registers only model metadata in the existing MongoDB `ml_model_registry`; it never writes examples to operational collections. `--register-mongo` requires the existing private `MONGODB_URI`. The JSON registry file is also saved beside the version directory.

The script compares Logistic Regression, Random Forest, and HistGradientBoosting using a stratified 70/15/15 train/validation/test split. Hyperparameters and model selection use training cross-validation and validation macro-F1; the held-out test is evaluated once after selecting the candidate. Metrics in the artifact are labeled synthetic test-set performance. They measure learning of generated rules only.

Internal FastAPI routes (both protected by `ML_SERVICE_TOKEN`):

- `GET /internal/v1/models/aircraft-suitability/status`
- `POST /internal/v1/models/aircraft-suitability/predict`

Example request:

```json
{
  "request": {
    "passengers": 8,
    "required_range_km": 4500,
    "max_hourly_budget_usd": 12000,
    "mission_type": "corporate"
  },
  "aircraft": {
    "capacity": 12,
    "range_km": 7000,
    "speed_kmh": 900,
    "hourly_rate_usd": 10000,
    "category": "Heavy Jet"
  }
}
```

The Node member endpoint is `POST /api/v1/jets/suitability/predict`. It requires authentication, accepts a current Fleet `aircraftId` and request requirements, reloads the aircraft from MongoDB, converts only unit-bearing fleet values, and forwards the request using the server-only ML service token. The Aircraft Advisor keeps its existing deterministic results as the baseline and invokes the ML model only when a member opts in and supplies exact passenger count and route distance. If inference is unavailable, the baseline remains visible and the UI does not label it as ML.

Synthetic labels are not genuine aviation outcomes. Predictions do not establish aircraft availability, operator acceptance, flight safety, or final charter price. Do not promote this model through the production `deployed` status. Real-world performance remains unknown until a separately approved set of genuine, consented charter outcomes is collected and evaluated.

## Development checks

Run `python -m pytest` from `ml-service/` after installing `requirements-dev.txt`. These tests cover deterministic feature helpers, quality gates, temporal split behavior, and lifecycle status transitions; they do not claim model performance. Run the root Jest suite separately for Node behavior.
