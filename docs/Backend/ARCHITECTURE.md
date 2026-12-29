# System Architecture — Bui & Help Trading WebApp (Backend)

## Deployment Topology (Separate Repositories & Hosting)

```mermaid
flowchart TB
    subgraph GH["GitHub (Private Repositories + Actions CI/CD)"]
        FE_REPO["bui-help-frontend (Next.js)"]
        BE_REPO["bui-help-backend (NestJS)"]
    end

    FE_REPO -->|"Auto-Deploy"| VERCEL["Vercel (Next.js PWA + Lightweight Charts)"]
    BE_REPO -->|"Docker / CI"| HOST["Persistent Backend Host (Linux VPS / Railway / Render)"]

    VERCEL -->|"HTTPS REST (/api/v1) + WSS Socket.IO"| HOST
    HOST --> PG[("PostgreSQL (Prisma)")]
    HOST --> REDIS[("Redis (Cache / PubSub / BullMQ)")]
    HOST -.->|"Optional & Authorized"| MT5["Broker API / Windows VPS MT5 Bridge"]
```

- **Why Backend runs separately from Vercel:** Persistent Socket.IO connections, continuous market data ingestion, candle aggregation, BullMQ background workers, and future MT5 connections require long-running processes — never short-lived serverless functions.
- **Cross-Repo Contract:** Backend publishes versioned `docs/frontend-handoff/openapi.v1.json` (`pnpm openapi:export`) and `docs/backend/WEBSOCKET_PROTOCOL.md`; `bui-help-frontend` generates TypeScript API types from the OpenAPI contract.

## Architectural Style

The backend is implemented as a **Modular Monolith** in **NestJS (TypeScript strict mode)** within a `pnpm` monorepo. Microservices are intentionally avoided during initial phases; the only optional external service is `apps/mt5-bridge` (Windows-only Python MT5 connector, deferred until broker authorization).

```text
bui-help-trading/
├── apps/
│   └── api/                   # NestJS REST API, WebSocket Gateway, Background Pipelines
├── packages/
│   ├── shared-types/          # Shared TypeScript contracts (REST, WS, Enums, Errors)
│   ├── trading-core/          # Pure market math, tick normalizer, candle aggregator, mock feed
│   └── database/              # Prisma schema (19 models + UserRole), SQL migration, seed
├── docs/                      # Engineering, API, WS, DB, Security, Deployment, Test docs
├── nginx/                     # Production reverse proxy config (TLS, WSS, rate limits)
├── scripts/                   # DB backup/restore helper docs & scripts
├── docker-compose.yml         # Local/dev API + PostgreSQL + Redis stack
└── .env.example               # Placeholder-only environment template
```

## Real-Time Market Data Pipeline (Phase 2)

```mermaid
flowchart LR
    Feed["Authorized Broker Feed / MockMarketDataProvider"] --> Provider["MarketDataProvider Interface"]
    Provider --> Normalizer["TickNormalizer (validate, dedupe, order)"]
    Normalizer --> Aggregator["CandleAggregator (bid/ask/last, sessions, rollover)"]
    Aggregator --> Cache["Redis Quote Cache / Candle Snapshot Cache"]
    Aggregator --> Persist["PostgreSQL (finalized candles only)"]
    Aggregator --> Bus["Redis Pub/Sub Event Bus"]
    Bus --> Gateway["NestJS Socket.IO Gateway (/market)"]
    Cache --> Rest["REST API (/candles, /quotes, /symbols, /market/status)"]
    Gateway --> Client["Next.js + Lightweight Charts PWA"]
    Rest --> Client
```

### Key Architectural Principles
1. **Never write per-tick to PostgreSQL.** Live quotes stay in Redis (or explicit dev-only in-memory cache); only finalized OHLC bars (and controlled periodic reconciliation batches) are persisted to PostgreSQL.
2. **Single upstream feed fan-out.** One authorized provider feed serves eligible subscribers through Redis Pub/Sub and Socket.IO rooms (`market:{SYMBOL}:{TIMEFRAME}`), subject to licensing and data entitlements.
3. **Truthful feed states.** Disconnected, stale, delayed, closed-market, and mock feeds are explicitly labeled (`MOCK`, `LIVE`, `DELAYED`, `STALE`, `DISCONNECTED`, `MARKET_CLOSED`). A disconnected or simulated feed is never advertised as `LIVE`.
4. **Deterministic candle aggregation.** `packages/trading-core` isolates all candle bucket math, timezone/session boundary checks, duplicate rejection, out-of-order handling, and closed-market gap protection from NestJS and Prisma so it can be exhaustively unit-tested and verified against reference MT5 bars.
5. **Strict provider & permission boundaries.** `MarketDataProvider`, `IBVerificationProvider`, `TradingAccountProvider`, and `EconomicCalendarProvider` are separate interfaces. IB membership verification never grants trading permissions.
6. **Production vs Development driver guardrails.** Default drivers are `prisma` (PostgreSQL) and `redis` (ioredis). An explicit `memory` driver exists strictly for local dev/E2E tests on hosts without Docker/PostgreSQL/Redis; Joi config validation **refuses startup** if `memory` drivers or `MARKET_WS_PUBLIC_MOCK=true` are enabled in `NODE_ENV=production`.

## Planned Module Layout

| Phase | Modules | Status |
| --- | --- | --- |
| Phase 1 | `config`, `common`, `database` (Prisma), `redis` (ioredis + pub/sub), `health` (`/health`, `/ready`, `/metrics`) | Implemented |
| Phase 2 | `broker`, `symbols`, `candles`, `market-data`, `websocket` (`/market`, auth-gated `/account`, `/signals`, `/notifications`) | Implemented |
| Phase 3 | `auth`, `users`, `ib-verification`, `audit` | Planned (DB schema & types ready) |
| Phase 4 | `indicators`, `signals`, `risk` | Planned (DB schema & types ready) |
| Phase 5 | `accounts`, `positions`, `trading` | Planned (DB schema & types ready) |
| Phase 6 | `economic-calendar`, `notifications`, `telegram`, `journal`, `admin` | Planned (DB schema & types ready) |
