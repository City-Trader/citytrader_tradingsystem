# Documentation Index (3 Folders: Frontend, Backend, database)

All documentation is organized into three role folders: `Frontend/`, `Backend/` (with `deployment/` and `phases/` subfolders), and `database/`.

## Frontend (`docs/Frontend/`)
*(Frontend Next.js code lives in the separate `bui-help-frontend` Vercel repository.)*
- [FRONTEND_INTEGRATION.md](Frontend/FRONTEND_INTEGRATION.md) — Next.js + Lightweight Charts + Auth/Cookie integration guide
- [openapi.v1.json](Frontend/openapi.v1.json) — Versioned OpenAPI 3.0 contract (`v0.2.0`, 32 paths) for `openapi-typescript`
- [postman_collection.json](Frontend/postman_collection.json) — Ready-to-import Postman collection

## Backend (`docs/Backend/`)
- [ARCHITECTURE.md](Backend/ARCHITECTURE.md) — Modular monolith & deployment topology
- [API_CONTRACT.md](Backend/API_CONTRACT.md) — REST `/api/v1` endpoints, envelopes, error codes
- [WEBSOCKET_PROTOCOL.md](Backend/WEBSOCKET_PROTOCOL.md) — Socket.IO namespaces, events, auth, reconnect rules
- [BROKER_INTEGRATION.md](Backend/BROKER_INTEGRATION.md) — Provider boundaries (`MOCK`, Lirunex, MetaApi, MT5 Bridge)
- [SECURITY.md](Backend/SECURITY.md) — Auth, CORS, CSRF, secret hygiene, trading safety controls

### Deployment & DevOps (`docs/Backend/deployment/`)
- [DEPLOYMENT.md](Backend/deployment/DEPLOYMENT.md) — Docker, VPS / Railway / Render hosting, backups
- [GIT_WORKFLOW.md](Backend/deployment/GIT_WORKFLOW.md) — Two-repo strategy, branch protection, conventional commits

### Phases & Reports (`docs/Backend/phases/`)
- [IMPLEMENTATION_PLAN.md](Backend/phases/IMPLEMENTATION_PLAN.md) — Master Phase 1–7 plan & checklist
- [TEST_REPORT.md](Backend/phases/TEST_REPORT.md) — Phase 1–2 test & benchmark report
- [PHASE_3_IMPLEMENTATION_PLAN.md](Backend/phases/PHASE_3_IMPLEMENTATION_PLAN.md) — Phase 3 design & audit plan
- [PHASE_3_COMPLETION_REPORT.md](Backend/phases/PHASE_3_COMPLETION_REPORT.md) — Phase 3 completion, tests & blockers report

## Database (`docs/database/`)
- [DATABASE_SCHEMA.md](database/DATABASE_SCHEMA.md) — Full ERD, 19 models, precision rules, retention policy
