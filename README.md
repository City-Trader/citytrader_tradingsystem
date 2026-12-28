# Bui & Help Trading WebApp — Backend (`bui-help-backend`)

Independent private backend repository (Modular Monolith) built with **NestJS**, **TypeScript (strict mode)**, **PostgreSQL + Prisma**, **Redis**, and **Socket.IO** for the Bui & Help Community trading PWA.

- **Frontend Repository:** `bui-help-frontend` (separate private repo, Next.js + Lightweight Charts → **Vercel**)
- **Backend Hosting:** Persistent Node.js / Docker host (**Linux VPS recommended**, or Railway / Render) supporting WebSockets, Redis, PostgreSQL, and BullMQ workers.
- **CI/CD:** GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) — lint, typecheck, Prisma validation, unit tests, PostgreSQL + Redis integration tests, production Docker build, dependency audit & Trivy scan, OpenAPI artifact export.
- **Current Phase:** Phase 1 (Backend Foundation) & Phase 2 (Real-Time Chart MVP) implemented.  
- **Market Data Notice:** Official Lirunex API access is **not yet confirmed**. The active default feed is `MOCK` (clearly labeled `isSimulated: true`, `connectionState: "MOCK"`). Live trading is **disabled by default**.

## Repository Structure

```text
bui-help-trading/
├── apps/
│   └── api/                   # NestJS API, Socket.IO gateway, broker adapters
├── packages/
│   ├── shared-types/          # Shared TypeScript API/WS/domain contracts
│   ├── trading-core/          # Decimal helpers, session math, tick normalizer, candle aggregator, mock feed
│   └── database/              # Full Prisma schema (19 models + UserRole), SQL migration, safe seed
├── docs/                      # Complete architecture, API, WS, DB, security, deployment & test docs
├── nginx/nginx.conf           # Production reverse proxy template (TLS/WSS/rate limits)
├── docker-compose.yml         # PostgreSQL + Redis + NestJS API development stack
└── .env.example               # Placeholder-only environment template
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

# 5. Build, test, and start API
pnpm build
pnpm test
pnpm test:e2e
pnpm dev
```

On Windows PowerShell where `.ps1` execution policy is restricted, invoke `pnpm.cmd`.

## Key Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)
- [docs/API_CONTRACT.md](docs/API_CONTRACT.md)
- [docs/WEBSOCKET_PROTOCOL.md](docs/WEBSOCKET_PROTOCOL.md)
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md)
- [docs/BROKER_INTEGRATION.md](docs/BROKER_INTEGRATION.md)
- [docs/FRONTEND_INTEGRATION.md](docs/FRONTEND_INTEGRATION.md)
- [docs/SECURITY.md](docs/SECURITY.md)
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- [docs/GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md)
- [docs/TEST_REPORT.md](docs/TEST_REPORT.md)
- [docs/openapi.v1.json](docs/openapi.v1.json)
- [docs/postman_collection.json](docs/postman_collection.json)
