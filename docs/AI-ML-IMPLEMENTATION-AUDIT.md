# SkyLuxe AI/ML implementation audit

Audit basis: repository inspection on 2026-11-15 and a read-only MongoDB source/data-quality audit on 2026-11-16. Secret-bearing `.env` files were not displayed or modified. Database records are present, but their production provenance and consent/legal basis are unverified; they are excluded from training unless explicit consent provenance is present.

## 1. Architecture map

| Area | Current implementation | Notes |
|---|---|---|
| Customer UI | Next.js 16 / React / TypeScript under `frontend/src` | The Aircraft Advisor and ARIS dashboard are present. Next.js proxies several API requests to the Express service. |
| Primary application API | Root `server.js`, Express, Mongoose, MongoDB | Mounts versioned and legacy routes under `/api` and `/api/v1`. This is the active integration point used by the recommendation proxy. |
| Data models | Root `models/` | Includes users, bookings, payments, fleet, search history, ARIS insight collections, conversations, and analytics events. |
| Auth | Root `middleware/requireAuth.js`, JWT and Passport sessions | User roles in the Mongoose model are only `user` and `admin`. Before this audit, ARIS route authorization was an unconditional pass-through; it now requires an authenticated admin. |
| Concierge / Cortex | Root `routes/ai.js` and `agents/` | Existing work includes authenticated chat, persisted user-scoped conversations, a tool registry, specialized agents/tools, and approval cards for proposed consequential actions. The corresponding files are currently uncommitted workspace changes. Provider configuration and deployed behavior were not verified. |
| ARIS | Root `routes/aris.js`, `models/ARIS.js`, `frontend/src/app/dashboard/aris/page.tsx` | Provides actual payment aggregates and historical destination search counts. Legacy prediction/insight collections are suppressed until provenance is available. |
| Python services | `skyluxe-backend/` (existing SQL-oriented API and Redis/Celery scaffold) plus new `ml-service/` | The dedicated Phase 1 FastAPI service reads the active MongoDB database, exposes an internal token-protected API, and shares the configured Redis broker for background jobs. It does not replace the existing backend. |
| Other legacy service | Root `app.py` (Flask) and `backend/` | Flask contains in-memory sample flight/lounge data; `backend/` has no evident active application code. These add deployment ambiguity. |

## 2. Existing AI/ML feature inventory

| Capability | What exists | Honest status |
|---|---|---|
| Aircraft recommendation | `POST /api/v1/jets/recommend` reads `Fleet` and ranks by capacity, range, hourly rate, and purpose keywords. Aircraft Advisor consumes it through a Next.js proxy. | Deterministic weighted heuristic; not trained ML. No route input, customer history, event feedback, or availability integration. |
| Recommendation events | `AnalyticsEvent` and `lib/analytics.js` capture generated, viewed, and selected recommendations with consent-gated identifiers and allowlisted properties. | Selection is a weak label; legacy rows are not training eligible. |
| Charter pricing | ARIS pricing insight schema/routes and flight price fields exist. | Existing adjustments are deterministic rules over counts or fixed placeholders; not historical charter-price regression. Aircraft costs, fuel, fees, and charter history are not established. |
| Demand forecasting | Search history model and ARIS endpoint shape exist. | The prediction endpoint now reports insufficient data. Natural-language destination queries return observed search counts only, explicitly not forecasts. Search coverage and booking labels are not yet proven sufficient. |
| Customer segmentation / CLV / churn | ARIS customer segment schema and dashboard views exist. | Prior segmentation used hardcoded thresholds, probabilities, fallback CLV values, and synthetic records. No validated CLV/churn model or evaluation. |
| Cortex | OpenAI-backed orchestration and tools exist in uncommitted work. | Not an enterprise multi-agent deployment; external knowledge retrieval, long-term consented preference memory, broad agent coverage, and integration verification remain incomplete. Booking/payment actions use approval workflow in current agent code. |
| Flight status / availability / delay | No verified provider adapter found in the active Express integration. | Not available; do not claim live inventory or disruption prediction. |
| Route optimization / profitability | UI pages and ARIS calculations exist. | Not approved flight planning; no verified aviation constraints, operational data, or validated route profit model. |
| Maintenance / fraud / conversion / CLV models | No trained, evaluated model artifacts or training pipelines found in active application code. | Not implemented. |
| MLOps | ARIS `ModelMetric` and inference log schemas exist. | The prior training path wrote invented model names/metrics, not a model registry or experiment tracking. Those writes are removed/disabled; no MLflow/Evidently integration was found. |

## 3. Data and integration availability

### Schemas found

- `AnalyticsEvent`: event ID/type/category, optional user/session reference, source, consent snapshot, training eligibility, validated properties, timestamp, and legacy metadata/IP/user-agent fields. New writes omit IP/user-agent and require consent before recording identity or properties.
- `ARIS.FlightSearch`: route, cabin, passenger count, timestamp, optional user reference.
- `Booking`, `Payment`, `Flight`, `Fleet`, and `User`: potentially useful operational records. The booking schema contains sensitive passenger document fields; model training must minimize or exclude them.
- `Conversation`: user-scoped agent conversation history. A separate customer preference-memory consent and deletion model was not found.

### Data audit (2026-11-16)

The configured MongoDB was read without changing data. Mongoose collection names were used. `fleets`: 7 records (2026-06-01); `bookings`: 16 (2026-06-13); `payments`: 15 (2026-06-13); `flightsearches`: 51 (2026-05-14 through 2026-09-17); `users`: 8 (2026-06-01 through 2026-06-13); `analyticsevents`: 23 (2026-06-13 through 2026-11-13). Required operational fields and timestamps were present on these records. All 8 users lack the explicit `privacy.analyticsConsent` field, and all 23 legacy events lack `eventId`, `eventCategory`, and consent provenance. No eligible training events were found. The source records overlap legacy synthetic-seeding paths and their genuine provenance has not been established; do not use them for training.

Candidate export sizes are 0 rows for aircraft recommendation, charter pricing, demand forecasting, and customer intelligence. All four fail the non-empty dataset quality gate. The reason is absent explicit consent/eligibility provenance; pricing also lacks verified cost/route inputs, customer intelligence has no future outcome labels, and recommendation selections are weak labels. These counts are a data audit, not evidence of model sufficiency. See `ml-service/README.md` for reproducible audit and export instructions.

### External integrations

No verified FlightAware, Cirium, Aviationstack, OpenSky, weather, NOTAM, charter-inventory, or aircraft scheduling connection was found in the active route path. Credentials were not inspected. Provider status is therefore **unverified / pending**, not connected.

## 4. Hardcoded and heuristic intelligence found

- ARIS `trainModelsInternal` previously wrote random demand confidence, made forecasts by fixed percentage multipliers, emitted arbitrary customer probabilities/CLV, generated pricing increases from booking counts, and inserted synthetic route, revenue, operational, and fleet metrics. It also inserted fixed “accuracy” and loss values as if models had been trained.
- ARIS natural-language query now returns recorded payment totals and destination search counts only. Other questions receive an explicit insufficient-data result; the UI must still be reviewed for query guidance and unsupported assumptions.
- ARIS demand, pricing, and route prediction handlers now return an explicit unavailable status instead of fixed scores.
- Aircraft fit scores are fixed weighted heuristic scores; API copy now identifies this, and the frontend displays fit rather than probability.
- Existing `seed-synthetic` route created fake customers, bookings, payments, and searches, then invoked the fake training routine. This route is now disabled.
- Dashboard labels and copy elsewhere still use “forecast”, “confidence”, “profit”, “real-time”, or ML language for unverified values; full ARIS audit and UI correction remain pending.

## 5. First dependency-aware implementation plan

1. **Integrity and access control (started in this pass):** require authentication and admin role for ARIS; disable synthetic seeding; make training endpoint report `not_trained`; remove invented metrics and the seed/retrain controls.
2. **Telemetry foundation:** implemented with event IDs, session/source, consent context, schema validation, deduplication, and consented recommendation lifecycle events.
3. **Data audit/quality:** implemented against actual MongoDB collections; candidate datasets remain empty and blocked pending verified consent, provenance, labels, and validation policy.
4. **Separate ML service:** a separate MongoDB-backed FastAPI service, authenticated internal API, Celery/Redis jobs, modular features/datasets/evaluation interfaces, and versioned model lifecycle metadata are implemented. No trainer, model, or inference adapter is registered.
5. **Recommendation:** use actual impression/click/inquiry/booking labels; compare a trained ranking model against the current documented heuristic on held-out data; keep heuristic fallback until promotion criteria pass.
6. **ARIS:** replace placeholder collections/query templates with actual aggregate analytics and explicit insufficient-data statuses. Add pricing/demand models only after data coverage and target definitions exist.
7. **External aviation integrations:** define adapter interfaces and freshness/error semantics; activate a provider only when credentials and applicable data access are configured and validated.
8. **Cortex and enterprise controls:** inventory current agent tools and test each authorization boundary, confirmation step, data scope, and failure path; then extend RAG/memory only with sources and consent controls.
9. **Operationalization:** tests, model registry, monitoring, retraining approval, deployment documentation, and runbooks.

## 6. Changes made during this audit

- ARIS endpoints now require a valid authenticated user with `admin` role. The current user model has no separate executive or operations role, so this uses the only elevated application role defined today.
- Data-count response no longer includes an invented expected accuracy and explicitly says counts do not establish model-training sufficiency.
- Fake ARIS training writes and synthetic production-data seeding are disabled; training reports `not_trained` until an actual validated pipeline exists.
- ARIS dashboard no longer offers synthetic seeding/retraining or displays the fabricated accuracy figure.
- ARIS dashboard suppresses unverified model registry rows and legacy insight arrays. It now presents unavailable states for unsupported fleet, pricing, customer propensity, and route metrics, and plots recorded payment totals rather than a fabricated revenue forecast.
- ARIS `/query` now uses MongoDB aggregates for payment totals and historical destination searches; it does not generate forecast, route profit, or customer propensity claims.

## 7. Known limitations and next steps

No trained model, aviation provider integration, live availability service, real forecast, or validated model performance is delivered. Continue collecting consented, validated events; establish genuine historical provenance and outcome labels; then conduct a separate Phase 2 readiness review before any training. The ARIS UI still contains legacy explanatory copy and the app still has unreviewed dashboard content outside the replaced metrics; continue the route-by-route review.

## 8. Phase 1 implementation details

- Central event types cover flight searches, recommendation generated/viewed/selected, inquiries, booking initiated/completed/cancelled, payment completed/failed, membership purchased/upgraded/renewed, and concierge requests/interactions/cancellations. Event attribution and event properties are retained only after explicit opt-in; raw message text and sensitive document fields are never tracked.
- MongoDB `AnalyticsEvent` has a unique sparse event ID index for legacy compatibility, timestamp, optional user/session references, source, consent snapshot, validated allowlisted properties, and training eligibility invariants. Duplicate client/business event IDs are idempotent.
- Ingestion audits fleet, booking, payment, search, user, and event records for counts, timestamp ranges, required-field omissions, duplicate event IDs, consent eligibility, and candidate dataset quality. Dataset exports omit direct customer identifiers and never fabricate samples or fill missing costs/labels.
- The FastAPI service lives in `ml-service/`. Node `/api/v1/ml/*` endpoints require authenticated administrators, and the Python internal API requires `ML_SERVICE_TOKEN`. Training remains gated off, even if the environment flag is set, until the dataset audit and a Phase 2 policy approve it. No current model is deployable.
- Background source audits and future training use a dedicated Celery app and the configured Redis broker. MLflow was evaluated and deferred because there are no qualified training runs or artifacts; the MongoDB registry stores lifecycle and evaluation history for this foundation.
- Node focused tests: `npm test -- --runInBand --coverage=false tests/analytics.test.js`; Python focused tests: from `ml-service`, `python -m pytest -q`. Latest observed results: Node analytics contract 4 passed; Python foundation checks 4 passed. Data generation completed with 0 candidate rows for each capability. These checks do not establish model performance.

## 9. Approved trip itinerary update (2026-11-19)

- Approval of a `travel_planning` concierge request now routes the member to a request-scoped itinerary page. The API checks request ownership before returning preferences or search results.
- The itinerary search adapter uses SerpApi's Google Flights, Google Hotels, and Google Maps endpoints. It requires the server-only `SERPAPI_KEY` environment variable. A local live-provider smoke check on 2026-11-19 returned dated flight options, hotel properties, and verified map places; this confirms the configured local key worked for those requests, not deployed credentials, ongoing quota, or guaranteed inventory. The adapter does not call the existing flight seeder, whose other-cabin prices and seat counts are derived placeholders.
- Flight fares are returned separately by direction and cabin, hotel results are restricted to reported 3-star class, and places are deduplicated by provider place ID. Search results are snapshots, not bookings or guaranteed availability. Missing keys/data produce unavailable states without fabricated fallback data.
- The old itinerary screen's hardcoded private-jet schedule has been removed from the approved-request path. Traveler count defaults to one only when absent and is disclosed in the UI; the member can change it and refresh results.
- See `docs/APPROVED-TRAVEL-ITINERARY.md`. A local direct live-provider smoke check was performed on 2026-11-19. A follow-up partial-trip check returned outbound options and destination places without a return date, while correctly withholding return fares and date-specific hotel rates. Search results are time-sensitive snapshots; deployed credentials, continuing account quota, and future responses still require runtime monitoring.

## 10. ORACLE knowledge service initial slice (2026-11-19)

- Added a dedicated PostgreSQL `oracle` schema migration and document/chunk storage path in `ml-service`, separate from operational MongoDB entities. Documents have stable source keys, versions, content hashes, access scope, and deletion behavior; chunks retain page/section citation metadata and optional pgvector embeddings.
- Added safe extraction for PDF, DOCX, TXT, Markdown, CSV, and JSON with size/type checks, page/section hints, bounded chunk counts, and no code execution. OCR is not integrated. Uploads are restricted to authenticated administrators, and the service streams them to ClamAV before parsing; absent or unavailable scanning fails closed.
- Added PostgreSQL full-text search and optional vector similarity combined with reciprocal-rank fusion. If embeddings are not configured or temporarily fail, indexing/search reports lexical-only retrieval. Optional `/ask` generation uses a separately configured compatible LLM provider, treats retrieved excerpts as untrusted data, and rejects unknown citation IDs; without that provider it returns evidence with a non-answer status.
- Added internal token-protected FastAPI endpoints, role-restricted Node endpoints, a Next.js route proxy, an administrator Knowledge Center, and scoped retrieval tools for the Cortex policy and aircraft-advisor agents. Non-admin search permission is derived from verified backend identity; clients cannot request admin-only scope.
- Local setup is operational on PostgreSQL 16 with pgvector 0.8.7. Six admin-only project references (73 current-version chunks) are indexed, including a curated public OEM specifications brief for five typed aircraft in the live fleet catalog. The generic Boeing Business Jet entry remains intentionally unexpanded because no subtype is recorded. No member records, operator-approved policies, or individual-aircraft manuals are indexed. A 15-query source-labeled retrieval smoke set returned its expected source in the top three on all 15 queries; this small curated set is not production-quality evaluation.
- ClamAV 1.5.5 runs on loopback as a Homebrew user service; a user LaunchAgent refreshes signatures every 12 hours and signals the daemon to reload. FastAPI health reports the database and scanner configured. Embeddings and generated answers remain disabled because no provider credentials/data-transfer approval are configured. OCR, cross-encoder reranking, broader retrieval evaluation, operator-source ownership, and approval of operational source documents remain outstanding. This work does not change model readiness or authorize training.
- Verification on 2026-11-19: ML-service Python tests 16/16 passed; Node/Jest tests 140/140 passed; frontend production build passed. Direct TypeScript checking still reports three pre-existing errors in checkout and the `model-viewer` JSX declarations; none were reported in the Knowledge Center page. This work does not change model readiness or authorize training.

## 11. Cortex execution lifecycle (2026-11-19)

- Added `AgentWorkflowRun` records scoped to the verified user and conversation. They persist agent, status, bounded step/tool success and duration checkpoints, approval count, timestamps, sanitized failure code, and a 90-day expiry. Prompt text, tool arguments, and tool result payloads are not duplicated into these records.
- Chat responses include a workflow ID; owners can inspect status through `GET /api/v1/ai/workflows/:id`. Existing approval messages link to the workflow run and update its status when decisions complete.
- The chat route enforces a 120-second deadline, forwards abort signals to the model/tools, and marks disconnected client turns cancelled. Automatic replay/retry and multi-agent delegation remain future work; this initial slice does not change agent selection or tool behavior.
- Focused verification: `tests/agents/aiRoute.test.js` and `tests/agents/approvals.test.js` passed (24 tests). No model training or external provider setup was performed.

## 12. AETHER aircraft suitability synthetic prototype (2026-11-20)

This is a separately requested experimental prototype. It intentionally uses synthetic training rows and is not a production-data model. The earlier historical-data audit remains valid: the real consented aircraft recommendation candidate dataset still has zero eligible rows, genuine charter outcomes remain unqualified, and no predictive model is production deployed. The new model is marked `trained_synthetic_prototype`; it cannot be promoted by the standard deployment route.

- Generated 10,000 synthetic aircraft/request pairs with fixed seed 42017; balanced rule-labelled classes: 3,334 suitable, 3,333 conditionally suitable, 3,333 unsuitable. Dataset CSV and metadata are under `ml-service/data/synthetic/`. Generator has no operational database read/write path and includes no customer PII.
- Features include passengers, exact required route range, optional hourly budget, current Fleet capacity, range converted from nm to km, speed normalized to km/h, listed hourly rate, aircraft/request category, mission type, and derived capacity/range/budget margins and requirement indicators. The Fleet schema has no reliable baggage-capacity field, so baggage is excluded. Missing values are preserved and handled through the saved training pipeline.
- Compared Logistic Regression, Random Forest, and HistGradientBoosting. Stratified split: train 7,000; validation 1,500; final untouched test 1,500. Three-fold stratified CV ran on training data. Random Forest was selected using validation macro-F1; final refit used train plus validation.
- Actual held-out synthetic test metrics: accuracy 0.9947, macro precision 0.9947, macro recall 0.9947, macro F1 0.9947, weighted F1 0.9947, OVR macro ROC-AUC 0.99996, multiclass Brier score 0.02461, and log loss 0.07889. Class supports were 500 each. Confusion matrix in order suitable / conditionally_suitable / unsuitable: `[[493, 7, 0], [1, 499, 0], [0, 0, 500]]`.
- These metrics measure approximation of synthetic rules only. Balanced synthetic prevalence makes class probabilities unsuitable as real-world confidence; no real SkyLuxe charter performance is established.
- Versioned estimator/preprocessing artifact, training config, candidate comparison, generated evaluation report, feature importance, confusion matrix and model card are saved in `ml-service/artifacts/aircraft_suitability_classifier/1.0.0/`. MongoDB `ml_model_registry` stores model metadata/status only; synthetic rows remain isolated from operational collections.
- FastAPI exposes token-protected `/internal/v1/models/aircraft-suitability/status` and `/internal/v1/models/aircraft-suitability/predict`. An authenticated, rate-limited Node route reloads current Fleet specifications before proxying. The existing deterministic Aircraft Advisor remains the baseline; the new UI is opt-in and clearly discloses synthetic limitations. Model/service unavailability does not silently become an ML prediction.
- Training methodology, feature definitions, interface and limitations: `docs/AETHER-AIRCRAFT-SUITABILITY.md`; exact run metrics are in the versioned artifact directory.
