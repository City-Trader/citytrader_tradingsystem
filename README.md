# Bui & Help Trading WebApp — Backend (`City-Trader/citytrader_tradingsystem`)

Independent private backend repository (Modular Monolith) built with **NestJS**, **TypeScript (strict mode)**, **PostgreSQL + Prisma**, **Redis**, and **Socket.IO** for the Bui & Help Community trading PWA.

- **Frontend Repository:** `bui-help-frontend` (separate private repo, Next.js + Lightweight Charts → **Vercel**)
- **Backend Hosting:** Persistent Node.js / Docker host (**Linux VPS recommended**, or Railway / Render) supporting WebSockets, Redis, PostgreSQL, and BullMQ workers.
- **CI/CD:** GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) — lint, typecheck, Prisma validation, unit tests, PostgreSQL + Redis integration tests, production Docker build, dependency audit & Trivy scan, OpenAPI artifact export.
- **Current Status:** Phase 1 (Foundation), Phase 2 (Real-Time Chart MVP), and Phase 3 (Auth, RBAC, Sessions & IB Verification) implemented on `feature/phase-3-auth-ib-verification`.
- **Market Data & Trading Safety:** Active provider is `MOCK` (`isSimulated: true`, `connectionState: "MOCK"`). Live trading is **disabled by default** (`GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`).

## Repository Map (By Role)

| Role | Path | Contents |
| --- | --- | --- |
| **Backend (NestJS API & WS)** | `apps/api/` | Auth, Users, IB Verification, Admin, Audit, Email, Permissions, Broker Adapters, Symbols, Candles, Market Data, Socket.IO Gateway, Health/Metrics |
| **Database (PostgreSQL + Prisma)** | `packages/database/` | Prisma schema (all models), SQL migrations, idempotent dev seed |
| **Trading Domain Core** | `packages/trading-core/` | Decimal helpers, DST/session math, tick normalizer, candle aggregator, deterministic mock feed |
| **Shared API/WS Contracts** | `packages/shared-types/` | Shared TypeScript enums, REST envelopes, DTOs, WS event types |
| **Frontend (Separate Repo)** | *(external repo)* | `bui-help-frontend` (Next.js → Vercel); consumes [docs/frontend-handoff/](docs/frontend-handoff/) |
| **Infrastructure & CI/CD** | `.github/`, `nginx/`, `docker-compose.yml`, `apps/api/Dockerfile`, `.env*.example` | GitHub Actions CI, reverse proxy TLS/WSS config, Docker stacks, env templates |
| **Documentation (By Role)** | `docs/` | Organized into `backend/`, `database/`, `frontend-handoff/`, `deployment/`, `phases/` |

```text
citytrader_tradingsystem/
├── apps/
│   └── api/                   # Backend — NestJS API, WebSocket gateway, broker adapters
├── packages/
│   ├── database/              # Database — Prisma schema, migrations, safe seed
│   ├── trading-core/          # Domain — Candle aggregation, tick normalizer, session math
│   └── shared-types/          # Shared — TypeScript API/WS/domain contracts
├── docs/
│   ├── README.md              # Documentation index
│   ├── backend/               # Architecture, REST API, WebSocket, Broker, Security
│   ├── database/              # ERD & schema documentation
│   ├── frontend-handoff/      # Next.js guide, OpenAPI v0.2.0, Postman collection
│   ├── deployment/            # VPS/Railway/Render deployment & Git workflow
│   └── phases/                # Implementation plans & test/completion reports
├── nginx/nginx.conf           # Production reverse proxy template (TLS/WSS/rate limits)
├── .github/                   # GitHub Actions CI/CD, PR template, CODEOWNERS, Dependabot
├── docker-compose.yml         # PostgreSQL + Redis + NestJS API development stack
└── .env*.example              # Placeholder-only templates (dev / staging / prod)
```

## Quick Start Commands

```bash
# 1. Install dependencies (uses committed pnpm-lock.yaml)
pnpm install

# 2. Generate Prisma client & validate schema
pnpm db:generate
pnpm db:validate

# 3. Start PostgreSQL & Redis via Docker Compose
cp .env.example .env
docker compose up -d postgres redis

# 4. Run migrations & safe development seed
pnpm db:migrate
pnpm db:seed

# 5. Build, export OpenAPI, test, and start API
pnpm build
pnpm openapi:export
pnpm test
pnpm test:e2e
pnpm dev
```

On Windows PowerShell where `.ps1` execution policy is restricted, invoke `pnpm.cmd`.

## Key Documentation (Start Here)

- **Index:** [docs/README.md](docs/README.md)
- **Backend:** [ARCHITECTURE.md](docs/backend/ARCHITECTURE.md) · [API_CONTRACT.md](docs/backend/API_CONTRACT.md) · [WEBSOCKET_PROTOCOL.md](docs/backend/WEBSOCKET_PROTOCOL.md) · [BROKER_INTEGRATION.md](docs/backend/BROKER_INTEGRATION.md) · [SECURITY.md](docs/backend/SECURITY.md)
- **Database:** [DATABASE_SCHEMA.md](docs/database/DATABASE_SCHEMA.md)
- **Frontend Handoff:** [FRONTEND_INTEGRATION.md](docs/frontend-handoff/FRONTEND_INTEGRATION.md) · [openapi.v1.json](docs/frontend-handoff/openapi.v1.json) · [postman_collection.json](docs/frontend-handoff/postman_collection.json)
- **Deployment & Git:** [DEPLOYMENT.md](docs/deployment/DEPLOYMENT.md) · [GIT_WORKFLOW.md](docs/deployment/GIT_WORKFLOW.md)
- **Phases & Reports:** [IMPLEMENTATION_PLAN.md](docs/phases/IMPLEMENTATION_PLAN.md) · [TEST_REPORT.md](docs/phases/TEST_REPORT.md) · [PHASE_3_COMPLETION_REPORT.md](docs/phases/PHASE_3_COMPLETION_REPORT.md)
