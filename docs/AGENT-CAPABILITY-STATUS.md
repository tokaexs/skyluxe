# SkyLuxe agent capability status

## Repository inventory (2026-11-19)

The Python catalog registers **21 routed agent roles** and the Node operational tool registry exposes the callable application tools. Each role has an explicit Python tool allowlist and shares the guarded FastAPI tool-call loop. They are routed by intent rules and are not 21 independent autonomous services. JavaScript modules under `agents/tools/` are Node-side business/data adapters, not agent runtimes or ML model implementations.

| Classification | Count | Meaning |
|---|---:|---|
| Fully verified end-to-end in the current environment | 0 | No provider-backed run for all roles was executed as part of this repository audit. |
| Partially functional, routed roles retained | 21 | Each has a route through the orchestrator and its referenced tools exist. Runtime completion still depends on the configured LLM provider, tool data, and integrations; coverage varies by role. |
| Scaffolded-only roles | 0 | No registered role is counted solely from an unused class or filename. |
| Implemented in bounded scope | 3 capabilities | Deterministic intent/entity extraction for two evaluation workflows, a dependency-aware plan executor that reuses registered roles/tools, and independent fleet/citation verification. This is not general LLM intent classification or arbitrary agent-to-agent delegation. |
| Not implemented | 1 capability | Durable restart/replay of an interrupted multi-agent plan. |

The 21 routed roles are: Concierge; Aircraft Advisor; Flight Recommendation; Commercial Flight Reliability; Itinerary Planner; Route Optimizer; Destination Intelligence; Membership Advisor; Experiences and Lounge Concierge; Disruption Assistant; Seat Advisor; Rewards and Wallet Advisor; Support and Policy; Security Sentinel; Passport Coach; Demand; Pricing; Operations; Fleet and Route; Customer Insights; Executive.

Actual tool families include fleet search/recommendation/conflict checks and listed-rate pricing basis; dated commercial flight search, heuristic ranking and historical reliability; member-owned profile, booking, request, rewards, passport, security, seat, disruption, invoice/refund and membership reads; approval-gated concierge/charter proposals; route ordering; ORACLE grounded ask/retrieval; and administrator-only observed demand, pricing/capacity, operations, fleet/request, customer aggregate, revenue and recommendation-feedback tools. The ARIS admin API is separate from the role chat router.

Provider/infrastructure status: chat execution uses OpenRouter when `OPENROUTER_API_KEY` is configured. The repository audit does not validate that credential or provider uptime. Commercial snapshots use SerpApi when configured. ORACLE retrieval is lexical-only in the current setup; its `/ask` endpoint uses configured answer-provider credentials and rejects citations that do not resolve to retrieved chunks. Local answer generation currently needs `ORACLE_LLM_API_KEY` and `ORACLE_LLM_MODEL`; embeddings are separately unconfigured. AETHER has no eligible training rows and no deployed model. These are provider/data limitations, not missing role files.

### AETHER synthetic prototype update (2026-11-20)

The aircraft suitability classifier is now available as an explicitly synthetic prototype trained on a reproducible generated dataset. This does not change the statement above about operational AETHER datasets: the consented aircraft recommendation dataset still has zero eligible historical examples, and no model is production-deployed. The prototype has model status `trained_synthetic_prototype`, may be exercised through the opt-in Aircraft Advisor panel, and cannot be promoted to the general `deployed` state. Its dataset labels come from documented synthetic rules; its synthetic test metrics do not estimate real-world charter performance. See `docs/AETHER-AIRCRAFT-SUITABILITY.md`.

### Separate Python model implementations (2026-11-20)

Unfitted capability estimators are separated under `ml-service/app/models/`: aircraft recommendation (`aircraft_recommendation.py`), charter pricing (`charter_pricing.py`), demand forecasting (`demand_forecasting.py`), and customer intelligence (`customer_intelligence.py`). They are Python/scikit-learn model definitions only; no trainer is registered and no model is fitted/deployed. The supplied synthetic dataset is specific to AETHER aircraft suitability and is deliberately not repurposed for these capabilities. Their existing audit result remains zero eligible genuine records; no additional historical records or metrics are claimed.

An admin-only live directory and recent execution view is available at `/dashboard/ai-control`; its API reports registered roles, tool resolution, configured-provider presence, and persisted workflow status. It deliberately does not claim model quality, provider uptime, or successful execution merely because a role is registered.

Two supervised request paths now compose existing roles and tools: aircraft requests execute fleet discovery, aircraft ranking, and a fresh-record verification pass; charter quote requests execute those steps plus listed-rate pricing context and verification. A charter proposal is prepared only after the user supplies a valid date and time, and it remains behind the existing approval card. The charter workflow cannot calculate a total price from the available records; it reports that missing basis. Plans support dependencies, concurrent independent steps, safe failure propagation, and persisted execution summaries. These two paths use deterministic classification and final-response fallbacks; a configured provider answer is retained only after constrained evidence checks.

The canonical routed-agent catalog, intent routing, prompts, and tool-call runtime are in `ml-service/app/agents/` and execute in Python FastAPI. The Node API forwards only the identity and role established by its authenticated session; callers cannot choose a role or user ID. Admin-only ARIS intents are routed only when the authenticated role is `admin`. Node retains the operational tool handlers, MongoDB access, and approval persistence behind a service-token-protected bridge; proposal tools remain approval-gated.

## Registered agents

| Agent | Status | Connected basis / limit |
|---|---|---|
| Concierge (A1) | Active | Private fleet, own profile/requests, choice-based clarification, approval-gated concierge and charter requests. |
| Aircraft Advisor (A2) | Implemented heuristic | Ranks `PrivateJet` records by passenger fit, Haversine airport distance for supported airports, listed range, hourly budget and amenities; includes pending/confirmed request-conflict counts by jet/date. This is not live aircraft availability. |
| Flight Recommendation (A3) | Implemented heuristic | The agent tool ranks actual commercial `Flight` records by fare, duration and only the caller's own completed/confirmed airline booking history. Google Flights search is a separate tool and does not itself produce personalized scores. The search page displays stored-record fit scores when matched and otherwise calculates a clearly labeled relative fare/duration comparison score from the returned result set. Unverified cabin seat counts are excluded from the agent score. Route cancellation history is withheld unless provenance is verified and at least 30 eligible outcomes exist. An admin evaluation tool computes NDCG@5/hit-rate@5 against cheapest-first only from consented, eligible recommendation selection pairs. It reports insufficient data when none qualify; this is not a trained ranker. |
| Commercial Flight Reliability | Guarded historical audit | The recommender calls a route-history audit for completed/cancelled Flight records. The current Flight schema has no provenance field and the audit has not verified these outcomes, so cancellation percentages are withheld. Current scheduled/delayed status is not an individual-flight probability. A rate requires verified outcome provenance and at least 30 eligible outcomes in the last 365 days. |
| Itinerary Planner (A4) | Implemented; live search needs `SERPAPI_KEY` | After approval, searches commercial flights, exact-date 3-star hotel listings, and real Google Maps places through SerpApi. Results are snapshots, not bookings or guaranteed availability. |
| Route Optimizer (A5) | Implemented classical algorithm | Uses current stored scheduled Flight records as directed edges; compares Held-Karp and nearest-neighbour plus 2-opt, and returns a sequence only when stored legs form a chronological itinerary with at least 60-minute connections. Does not model delays, visas or ground legs. |
| Destination Intelligence (A6) | Limited, data-backed | Combines the member's own passport/favorites with destinations served in future scheduled Flight records. No editorial descriptions or experiences catalog. |
| Membership Advisor (A7) | Implemented advisory | Reads current configured plan benefits/prices and the caller's tier, points and wallet balance. No upgrade probability is shown; ML-5 is not deployed. |
| Experiences and Lounge Concierge (A8) | Limited, approval-gated | Uses caller's saved service preferences and can propose a concierge request. No verified lounge/experience catalog or availability. |
| Disruption Assistant (A9) | Implemented on-demand advisory | Checks the caller's upcoming booked flights for stored delayed/cancelled status and lists later same-route database alternatives. No live status feed, event trigger, hold or rebooking. |
| Seat Advisor (A10) | Limited, inventory-only | Reads cabin seat counts for a public flight record. No seat map, seat positions or adjacency data; it must not assign a seat. |
| Rewards and Wallet Advisor (A11) | Implemented advisory | Reads the caller's SkyCoins, redemption state and configured coupon point requirements. No cash-value, expiry or coupon savings claim unless the catalog includes it. |
| Support and Policy (A12) | Implemented, narrow source | Reads exact current cancellation rules from the booking endpoint and caller-owned invoice/refund/request records. Baggage and other undocumented rules return an explicit source gap; this is not general policy RAG. |
| Security Sentinel (A13) | Implemented summary | Summarizes caller-owned stored security event counts and unique signatures without revealing IP/user-agent strings. No risk score or auth changes. |
| Passport Coach (A14) | Limited, data-backed | Reads caller-owned passport stamps/achievements and can list destinations with future scheduled flights. No achievement-rule catalog to confirm completion suggestions. |
| Demand Agent (B1) | Historical only | Admin-only historical FlightSearch route counts, labeled as descriptive and with provenance caveat. No forecast or deployed demand model. |
| Pricing Agent (B2) | Guarded observed pricing | Administrator-only stored future commercial fare/capacity snapshots plus a member-available charter pricing basis from actual fleet hourly rates and great-circle distance. It cannot compute a total charter quote without verified duration, repositioning, fees, taxes, and operator confirmation. No validated load-factor, elasticity, or deployed fare model. |
| Operations Agent (B3) | Current records only | Admin-only current Flight.status counts and stored upcoming delayed/cancelled rows. No live feed or risk prediction. |
| Fleet and Route Agent (B4) | Request counts only | Admin-only fleet records and charter request counts. No utilization, booked hours, empty-leg, revenue, or profitability claims. |
| Customer Insights Agent (B5) | Aggregate counts only | Admin-only membership and booking status aggregates. No customer-level exposure, segmentation, churn, or CLV predictions. |
| Executive Agent (B6) | Implemented read-only tool bundle | Admin-only agent can call the observed-data tools and recommendation-feedback evaluation, names sources, and avoids predictive claims. `/aris/query` uses it and preserves a narrow recorded-aggregate fallback if the LLM is unavailable. |

“Registered” does not mean a model is trained or a missing integration exists. The four Phase 1 model capabilities remain `insufficient_data` per `AI-ML-IMPLEMENTATION-AUDIT.md`. Do not run training or expose customer-level records to ARIS tools until the data audit qualifies them.

## Workflow execution state

Cortex chat turns persist owner-scoped `AgentWorkflowRun` records with selected roles, execution-step status, tool checkpoints, verification findings, provider-generated flag, and final response; prompts and tool arguments/results are not duplicated. `GET /api/v1/ai/workflows/:id` checks ownership in its database query. Automatic replay/retry remains unimplemented. See `docs/AGENT-WORKFLOW-ORCHESTRATION.md`.

## Choice-based itinerary clarification

`ask_multiple_choice` is an interaction tool, not a booking action. It returns one question with 2–6 options; the API stores the choices with the conversation, and the concierge UI renders selectable buttons. “Other” focuses the free-text input. A selected choice is sent as the next normal user message. Charter and concierge proposals still require the existing explicit approval card.

## Commercial flight search

`search_commercial_flights` uses Google Flights through SerpApi for a dated search when `SERPAPI_KEY` is configured. It returns provider snapshots, not confirmed inventory or bookings. If the provider is unavailable, it reports that limitation and can separately show stored SkyLuxe schedule records; those records are not described as live availability, and unverified seat counts are omitted. A date is required for current provider search. `get_my_booking_history` is filtered by the authenticated user ID and omits passenger names and documents. The itinerary agent prepares a travel-planning request for explicit approval; the approved itinerary surface also uses the SerpApi adapter for flight, hotel, and map snapshots.

The approved A4 itinerary flow uses the separate `lib/travelItinerarySearch.js` live search adapter for flight fares, hotel rates, and map place records. It requires `SERPAPI_KEY`; the experience and its safe fallback behavior are documented in `docs/APPROVED-TRAVEL-ITINERARY.md`.
