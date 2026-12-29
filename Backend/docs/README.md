# Documentation Index (Root 3-Folder Layout: Frontend, Backend, database)

Repository documentation lives inside its corresponding top-level folder (`Frontend/`, `Backend/docs/`, `database/docs/`).

## Frontend (`Frontend/`)

*(Frontend Next.js code lives in the separate `bui-help-frontend` Vercel repository.)*

- [FRONTEND_INTEGRATION.md](../../Frontend/FRONTEND_INTEGRATION.md) — Next.js + Lightweight Charts + Auth/Cookie + Phase 4 guide
- [openapi.v1.json](../../Frontend/openapi.v1.json) — Versioned OpenAPI 3.0 contract (`v0.3.0`, 50 paths / 52 ops) for `openapi-typescript`
- [postman_collection.json](../../Frontend/postman_collection.json) — Ready-to-import Postman collection (10 folders)

## Backend (`Backend/docs/`)

- [ARCHITECTURE.md](ARCHITECTURE.md) — Modular monolith & deployment topology
- [API_CONTRACT.md](API_CONTRACT.md) — REST `/api/v1` endpoints, envelopes, error codes
- [WEBSOCKET_PROTOCOL.md](WEBSOCKET_PROTOCOL.md) — Socket.IO namespaces, events, auth, reconnect rules
- [BROKER_INTEGRATION.md](BROKER_INTEGRATION.md) — Provider boundaries (`MOCK`, Lirunex, MetaApi, MT5 Bridge)
- [SECURITY.md](SECURITY.md) — Auth, CORS, CSRF, secret hygiene, trading safety controls
- [SIGNAL_ENGINE_ARCHITECTURE.md](SIGNAL_ENGINE_ARCHITECTURE.md) — Phase 4 analytics pipeline & transactional outbox
- [STRATEGY_DEVELOPMENT_GUIDE.md](STRATEGY_DEVELOPMENT_GUIDE.md) — Versioned strategy interface & approval gates
- [KEY_LEVEL_ENGINE.md](KEY_LEVEL_ENGINE.md) — Broker-session PDH/PDL/MLP & closed-bar indicators
- [RISK_CALCULATION_SPECIFICATION.md](RISK_CALCULATION_SPECIFICATION.md) — Decimal USD/USC sizing & downward lot grid
- [SIGNAL_LIFECYCLE.md](SIGNAL_LIFECYCLE.md) — State machine, TP/SL geometry & ambiguous OHLC policy

### Deployment & DevOps (`Backend/docs/deployment/`)

- [DEPLOYMENT.md](deployment/DEPLOYMENT.md) — Docker, VPS / Railway / Render hosting, backups
- [GIT_WORKFLOW.md](deployment/GIT_WORKFLOW.md) — Two-repo strategy, branch protection, conventional commits

### Phases & Reports (`Backend/docs/phases/`)

- [IMPLEMENTATION_PLAN.md](phases/IMPLEMENTATION_PLAN.md) — Master Phase 1–7 plan & checklist
- [TEST_REPORT.md](phases/TEST_REPORT.md) — Phase 1–2 test & benchmark report
- [PHASE_3_IMPLEMENTATION_PLAN.md](phases/PHASE_3_IMPLEMENTATION_PLAN.md) — Phase 3 design & audit plan
- [PHASE_3_COMPLETION_REPORT.md](phases/PHASE_3_COMPLETION_REPORT.md) — Phase 3 completion, tests & blockers report
- [PHASE_4_IMPLEMENTATION_PLAN.md](phases/PHASE_4_IMPLEMENTATION_PLAN.md) — Phase 4 scope & implementation plan
- [PHASE_4_COMPLETION_REPORT.md](phases/PHASE_4_COMPLETION_REPORT.md) — Phase 4 verification, tests & blockers report

## Database (`database/docs/`)

- [DATABASE_SCHEMA.md](../../database/docs/DATABASE_SCHEMA.md) — Full ERD, models, precision rules, retention policy
