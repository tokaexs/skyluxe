# ORACLE knowledge service (initial phase)

This service ingests administrator-approved PDF, DOCX, TXT, Markdown, CSV, and JSON files, stores document metadata and extracted chunks in a dedicated PostgreSQL `oracle` schema, and returns cited evidence excerpts. Its optional `/ask` endpoint generates answers only when a compatible LLM response validates and cites retrieved chunk IDs. It never treats uploaded text as instructions or reads operational MongoDB customer, booking, or payment records.

## Setup

1. Install `ml-service/requirements.txt` in the ML service environment.
2. Configure `ORACLE_DATABASE_URL` for a dedicated PostgreSQL database. Install the server-side `vector` extension (`pgvector`) and ensure the database role can create that extension, schema, tables, and indexes during the first migration.
3. Set the same `ML_SERVICE_TOKEN` in Node and Python. Keep the FastAPI service on a private interface; browser requests go through Express and the Next.js route proxy.
4. Configure `ORACLE_CLAMD_HOST` and `ORACLE_CLAMD_PORT` for a private ClamAV `clamd` daemon before uploading documents. ORACLE streams every upload to ClamAV and rejects detections. If scanner settings are absent, unreachable, or return an invalid response, ingestion fails closed with HTTP 503; existing indexed documents remain searchable. Never expose `clamd` publicly. On the configured local Mac, ClamAV is bound to `127.0.0.1:3310`; a user LaunchAgent refreshes signatures every 12 hours and tells `clamd` to reload. To run an update manually, use `freshclam --config-file=/opt/homebrew/etc/clamav/freshclam.conf`.
5. Optionally set `ORACLE_OPENAI_API_KEY` after confirming that the approved document corpus may be sent to OpenAI for embeddings. Without it, indexing/search uses PostgreSQL full-text search. A temporary embedding-provider failure also falls back to keyword retrieval. To enable generated answers, separately set `ORACLE_LLM_BASE_URL`, `ORACLE_LLM_MODEL`, and `ORACLE_LLM_API_KEY` after approving the data transfer; the query and retrieved excerpts are sent to that provider.
6. Start the Python service and Node API, then call `POST /api/v1/knowledge/migrate` as an administrator. The operation creates schema `oracle`; it does not migrate operational records.
7. Upload approved files with `POST /api/v1/knowledge/documents` as an administrator. `accessScope` defaults to `admin`; only explicitly public documents are returned to non-admin members.
8. Search with `POST /api/v1/knowledge/search` or ask with citations using `POST /api/v1/knowledge/ask`, both accepting `{ "query": "...", "limit": 6 }`. The server derives access scope from the verified user role, not a client-supplied permission flag.
9. Cortex's Support and Policy and Aircraft Advisor agents can call the same scoped retrieval service and must cite returned document metadata.

## Retrieval diagnostic

Run `cd ml-service && .venv/bin/python -m scripts.evaluate_knowledge_retrieval` to check a small set of manually labeled queries against the currently indexed admin project documents. It reports expected-source rank, Hit@3, and MRR@5. The probe cases are diagnostic only; they contain no customer data and must not be presented as production retrieval-quality results. Review expected source labels when documents change.

## Safety and limitations

- Current local index: six admin-only repository references (73 current-version chunks), including the AI/ML audit, capability inventory, roadmap, ORACLE guide, approved itinerary guide, and public OEM aircraft specification summary. It contains no member records, operator-approved procedures, or aircraft operating/maintenance manuals. Retrieval is lexical; embeddings and generated answers are not configured.
- Local malware scanner: ClamAV 1.5.5 is running via the Homebrew user service on loopback. A user LaunchAgent refreshes signatures every 12 hours and sends the daemon a reload notification. The ORACLE service health endpoint reports it as configured; each upload still checks live daemon availability and fails closed.

- Upload limit is 10 MiB. Supported types are parsed as text; encrypted PDFs, unsupported files, binary text, and files without extractable text are rejected. Scanned PDFs need OCR, which is not enabled.
- File extension, parser, byte limit, extracted-text, and ClamAV scan checks are implemented. A reachable ClamAV daemon remains an operational requirement for uploads; the endpoint blocks ingestion when it is not configured.
- Revisions are grouped by `sourceKey` and access scope. A changed file creates a new version; retrieval serves only the latest indexed version. Exact duplicate content in the same scope is idempotent.
- Removing a document deletes its extracted chunks and embeddings through a foreign-key cascade.
- Citations include document title, source key, version, and page/section metadata when available. Keyword/vector results are combined with reciprocal-rank fusion. No cross-encoder reranker has been selected or evaluated yet.
- Embeddings and answer generation are provider-dependent. A document is still usable through keyword retrieval when embeddings are unconfigured. `/search` returns excerpts; `/ask` returns a generated answer only when the model response validates and cites retrieved chunks, otherwise it returns evidence and a non-answer status.
- Do not upload customer files or private operational records in this phase. Admin scope is an access boundary, not a substitute for data minimization, source authorization, or legal review.
- `ORACLE_DATABASE_URL` and embedding credentials are independent from MongoDB and remain optional until the database and provider are configured.
- `ORACLE_CLAMD_HOST` is required for uploads; `ORACLE_CLAMD_PORT` defaults to `3310` and `ORACLE_CLAMD_TIMEOUT_SECONDS` defaults to `15`. Keep the daemon on a private interface.
