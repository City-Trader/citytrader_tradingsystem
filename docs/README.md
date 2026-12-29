# Documentation Index (Grouped by Role)

All documentation is organized by responsibility so Backend, Frontend, Database, and DevOps contributors can find what they need immediately.

## Backend (`docs/backend/`)
- [ARCHITECTURE.md](backend/ARCHITECTURE.md) — Modular monolith & deployment topology
- [API_CONTRACT.md](backend/API_CONTRACT.md) — REST `/api/v1` endpoints, envelopes, error codes
- [WEBSOCKET_PROTOCOL.md](backend/WEBSOCKET_PROTOCOL.md) — Socket.IO namespaces, events, auth, reconnect rules
- [BROKER_INTEGRATION.md](backend/BROKER_INTEGRATION.md) — Provider boundaries (`MOCK`, Lirunex, MetaApi, MT5 Bridge)
- [SECURITY.md](backend/SECURITY.md) — Auth, CORS, CSRF, secret hygiene, trading safety controls

## Database (`docs/database/`)
- [DATABASE_SCHEMA.md](database/DATABASE_SCHEMA.md) — Full ERD, 19 models, precision rules, retention policy

## Frontend Handoff (`docs/frontend-handoff/`)
*(Frontend Next.js code lives in the separate `bui-help-frontend` Vercel repository.)*
- [FRONTEND_INTEGRATION.md](frontend-handoff/FRONTEND_INTEGRATION.md) — Next.js + Lightweight Charts + Auth/Cookie integration guide
- [openapi.v1.json](frontend-handoff/openapi.v1.json) — Versioned OpenAPI 3.0 contract (`v0.2.0`, 32 paths) for `openapi-typescript`
- [postman_collection.json](frontend-handoff/postman_collection.json) — Ready-to-import Postman collection

## Deployment & DevOps (`docs/deployment/`)
- [DEPLOYMENT.md](deployment/DEPLOYMENT.md) — Docker, VPS / Railway / Render hosting, backups
- [GIT_WORKFLOW.md](deployment/GIT_WORKFLOW.md) — Two-repo strategy, branch protection, conventional commits

## Phases & Reports (`docs/phases/`)
- [IMPLEMENTATION_PLAN.md](phases/IMPLEMENTATION_PLAN.md) — Master Phase 1–7 plan & checklist
- [TEST_REPORT.md](phases/TEST_REPORT.md) — Phase 1–2 test & benchmark report
- [PHASE_3_IMPLEMENTATION_PLAN.md](phases/PHASE_3_IMPLEMENTATION_PLAN.md) — Phase 3 design & audit plan
- [PHASE_3_COMPLETION_REPORT.md](phases/PHASE_3_COMPLETION_REPORT.md) — Phase 3 completion, tests & blockers report
