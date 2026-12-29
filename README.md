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
| **Frontend (Separate Repo Handoff)** | `Frontend/` | Next.js integration guide, OpenAPI `v0.3.0`, Postman collection *(Next.js source lives in separate `bui-help-frontend` repo → Vercel)* |
| **Backend (NestJS + Core + Types)** | `Backend/` | `api/` (NestJS API & WS), `trading-core/` (pure Decimal math), `shared-types/` (TS contracts), `docs/` (Backend specs, deployment, phases) |
| **Database (PostgreSQL + Prisma)** | `database/` | Prisma schema (all models), SQL migrations, idempotent dev seed, `docs/DATABASE_SCHEMA.md` |
| **Infrastructure & CI/CD** | `.github/`, `nginx/`, `docker-compose.yml`, `Backend/api/Dockerfile`, `.env*.example` | GitHub Actions CI, reverse proxy TLS/WSS config, Docker stacks, env templates |

```text
citytrader_tradingsystem/
├── Frontend/                  # Next.js handoff pack (guide, OpenAPI v0.3.0, Postman)
├── Backend/
│   ├── api/                   # NestJS API, WebSocket gateway, broker adapters, Dockerfile
│   ├── trading-core/          # Pure Decimal math: candles, sessions, key levels, indicators, risk
│   ├── shared-types/          # Shared TypeScript API/WS/domain contracts
│   └── docs/                  # Architecture, API, WS, Broker, Security, deployment/, phases/
├── database/
│   ├── prisma/                # Prisma schema, SQL migrations, safe seed
│   ├── src/                   # Generated/exported Prisma client wrapper
│   └── docs/                  # DATABASE_SCHEMA.md (ERD & precision rules)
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

- **Index:** [Backend/docs/README.md](Backend/docs/README.md)
- **Frontend:** [FRONTEND_INTEGRATION.md](Frontend/FRONTEND_INTEGRATION.md) · [openapi.v1.json](Frontend/openapi.v1.json) · [postman_collection.json](Frontend/postman_collection.json)
- **Backend:** [ARCHITECTURE.md](Backend/docs/ARCHITECTURE.md) · [API_CONTRACT.md](Backend/docs/API_CONTRACT.md) · [WEBSOCKET_PROTOCOL.md](Backend/docs/WEBSOCKET_PROTOCOL.md) · [BROKER_INTEGRATION.md](Backend/docs/BROKER_INTEGRATION.md) · [SECURITY.md](Backend/docs/SECURITY.md)
- **Phase 4 Specs:** [SIGNAL_ENGINE_ARCHITECTURE.md](Backend/docs/SIGNAL_ENGINE_ARCHITECTURE.md) · [STRATEGY_DEVELOPMENT_GUIDE.md](Backend/docs/STRATEGY_DEVELOPMENT_GUIDE.md) · [KEY_LEVEL_ENGINE.md](Backend/docs/KEY_LEVEL_ENGINE.md) · [RISK_CALCULATION_SPECIFICATION.md](Backend/docs/RISK_CALCULATION_SPECIFICATION.md) · [SIGNAL_LIFECYCLE.md](Backend/docs/SIGNAL_LIFECYCLE.md)
- **Deployment & Git:** [DEPLOYMENT.md](Backend/docs/deployment/DEPLOYMENT.md) · [GIT_WORKFLOW.md](Backend/docs/deployment/GIT_WORKFLOW.md)
- **Phases & Reports:** [IMPLEMENTATION_PLAN.md](Backend/docs/phases/IMPLEMENTATION_PLAN.md) · [TEST_REPORT.md](Backend/docs/phases/TEST_REPORT.md) · [PHASE_3_COMPLETION_REPORT.md](Backend/docs/phases/PHASE_3_COMPLETION_REPORT.md) · [PHASE_4_COMPLETION_REPORT.md](Backend/docs/phases/PHASE_4_COMPLETION_REPORT.md)
- **Database:** [DATABASE_SCHEMA.md](database/docs/DATABASE_SCHEMA.md)
