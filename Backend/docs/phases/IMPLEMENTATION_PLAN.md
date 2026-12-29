# Implementation Plan & Development Checklist

> **Current Execution Scope:** Phase 1 (Backend Foundation) & Phase 2 (Real-Time Chart MVP).  
> Phases 3–7 are architected in the schema, interfaces, and API contracts, and will be implemented sequentially after Phase 1–2 verification and external dependencies are cleared.

## Reference Specification Analysis

Source: `Bui_Help_WebApp_Technical_Specification.docx` (Draft v1.0, 28 Dec 2026).

### Confirmed Decisions

- Backend: NestJS + TypeScript (strict mode) on Node.js LTS, Modular Monolith.
- Monorepo: `pnpm` workspaces (`apps/api`, `packages/database`, `packages/shared-types`, `packages/trading-core`).
- Database: PostgreSQL + Prisma ORM (all 19 required models designed up front; `Decimal` for financials, `BigInt` for MT5 ticket IDs, UTC timestamps, composite unique candle constraint).
- Cache / PubSub / Queues: Redis (`ioredis`) + BullMQ (Phase 6 alerts/background jobs).
- Real-Time: NestJS Socket.IO WebSocket Gateway (`/market`, `/account`, `/signals`, `/notifications`).
- Frontend Partner: Next.js + Lightweight Charts (backend-only repo; full integration docs provided).
- Default local market data provider: `MOCK` (explicitly labeled simulated data; never presented as live).

### Missing Requirements & External Dependencies

| Dependency / Open Question | Impact | Phase Blocked / Constrained | Mitigation |
| --- | --- | --- | --- |
| Official Lirunex API docs, auth & redistribution approval | Cannot fetch live Lirunex market data or auto-verify IB | Phase 2 live feed, Phase 3 auto-IB, Phase 5 live/demo MT5 | Build provider interfaces + `MOCK` feed + manual IB admin review |
| Lirunex server timezone, DST schedule & symbol suffixes | Exact D1 / PDH / PDL / MLP boundaries and symbol mapping | Phase 2 parity, Phase 4 key levels | Configurable `BrokerServer.timezone` & `Symbol.brokerSymbol` mapping |
| MetaApi / Windows VPS MT5 Python bridge approval | Alternative feed & trade execution path | Phase 5 MT5 integration | Documented interface boundaries only (`NOT_CONFIGURED`) |
| Project owner's exact trading strategy rules | Cannot emit real Buy/Sell signals | Phase 4 signal activation | `Strategy` interface + inactive strategy version + deterministic fixtures |
| Economic calendar provider key (e.g., Trading Economics) | Cannot pull real economic news | Phase 6 news alerts | `EconomicCalendarProvider` interface + scheduling boundary |
| Telegram bot token & authorized VIP group ID | Cannot send live Telegram alerts | Phase 6 Telegram bot | `grammY` adapter boundary + DB schema ready |
| Local host tooling (Docker / PostgreSQL / Redis) | Host workstation lacks Docker, PostgreSQL, and Redis | Runtime container/DB tests on this host | Generate verified Prisma migration SQL, Docker Compose + Nginx configs, and test NestJS + Socket.IO E2E via explicit non-production `MEMORY` persistence/bus drivers |

---

## Phased Delivery Checklist

### Phase 1: Backend Foundation *(Current)*

- [x] Inspect workspace and toolchain environment.
- [x] Analyze `Bui_Help_WebApp_Technical_Specification.docx`.
- [ ] Scaffold `pnpm` monorepo (`apps/api`, `packages/shared-types`, `packages/database`, `packages/trading-core`).
- [ ] Configure TypeScript strict mode, ESLint, Prettier, Jest, and committed lockfile (`pnpm-lock.yaml`).
- [ ] Create full Prisma schema (all 19 required models + `UserRole` join), generate initial SQL migration, validate schema, and add safe idempotent dev seed.
- [ ] Implement NestJS configuration module with Joi validation (fail fast on invalid prod config; forbid `MEMORY` drivers and public anonymous mock WS in production).
- [ ] Implement structured Pino logging with correlation IDs (`x-request-id`) and sensitive-data redaction.
- [ ] Implement global response envelope, exception filter with stable error codes (`UNAUTHORIZED`, `FORBIDDEN`, `FEED_STALE`, `INVALID_SYMBOL`, etc.), Helmet, CORS allowlist, validation pipe, throttling.
- [ ] Implement PostgreSQL (`PrismaService`) and Redis (`RedisService`) infrastructure modules with graceful shutdown and explicit driver modes (`prisma`/`redis` default; dev-only opt-in `memory`).
- [ ] Implement `GET /api/v1/health`, `GET /api/v1/ready`, and `GET /api/v1/metrics` (Prometheus-friendly text metrics + JSON health detail).
- [ ] Configure Swagger / OpenAPI (`/api/docs`, `/api/docs-json`) and generate Postman collection artifact.
- [ ] Provide `docker-compose.yml`, dev/prod `Dockerfile`, `nginx/nginx.conf`, `.env.example`, and backup/recovery documentation.

### Phase 2: Real-Time Chart MVP *(Current)*

- [ ] Implement `packages/trading-core`:
  - Timeframe math (`M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1`) and broker session/timezone utilities.
  - Tick normalization, duplicate detection, and out-of-order handling.
  - Independent `CandleAggregator` supporting `bid`/`ask`/`last` price basis, interval rollover, closed-market gap protection, finalization, and reconciliation/comparison against reference bars.
  - Decimal-safe price/spread helpers (`decimal.js`) and deterministic seeded `MOCK` market generator.
- [ ] Implement `broker` module with separated `MarketDataProvider`, `IBVerificationProvider`, `TradingAccountProvider`, and `EconomicCalendarProvider` interfaces.
- [ ] Implement `MockMarketDataProvider` (active default; clearly labeled `MOCK` / `isSimulated: true`) plus explicit boundary adapters (`LirunexMarketDataProvider`, `MetaApiMarketDataProvider`, `MT5BridgeMarketDataProvider`).
- [ ] Implement `symbols` module (`GET /api/v1/symbols`) with configurable broker-symbol mapping and mock specs (`XAUUSD` default, `isMockSpec: true`).
- [ ] Implement `candles` module (`GET /api/v1/candles`) returning ~500 oldest-first UTC bars in Lightweight Charts compatible Unix seconds, cached in Redis (or dev memory store), with reconciliation/backfill.
- [ ] Implement `market-data` pipeline: feed -> tick normalizer -> candle aggregator -> quote cache -> pub/sub -> persistence on candle finalization -> latency/age/drop/duplicate metrics -> feed status state machine (`MOCK`, `LIVE`, `DELAYED`, `STALE`, `DISCONNECTED`, `MARKET_CLOSED`).
- [ ] Implement `GET /api/v1/quotes` and `GET /api/v1/market/status`.
- [ ] Implement Socket.IO WebSocket Gateway with namespaces `/market`, `/account`, `/signals`, `/notifications`:
  - JWT handshake verification ready for Phase 3 (`MARKET_WS_PUBLIC_MOCK=true` allowed only outside production for Phase 2 frontend integration).
  - `/market`: `market:subscribe`, `market:unsubscribe`, `market:heartbeat`, `market:sync` (replay cursor / snapshot recovery), `market:quote`, `market:candle`, `market:status`.
  - Rooms per `symbol:timeframe`, per-client subscription limits, Redis pub/sub fan-out (with Socket.IO Redis adapter ready), monotonic sequence numbers, bounded replay buffer, backpressure/slow-client guard.
  - `/account`, `/signals`, `/notifications`: authenticated namespaces enforcing JWT; unauthorized connections rejected cleanly.
- [ ] Write unit, integration, and WebSocket E2E tests (including candle boundary rollover, duplicate/late ticks, closed-market gaps, reconnect recovery, error envelopes, latency benchmark).
- [ ] Complete frontend integration documentation (`docs/Backend/API_CONTRACT.md`, `docs/Backend/WEBSOCKET_PROTOCOL.md`, `docs/Frontend/FRONTEND_INTEGRATION.md`, `docs/Backend/phases/TEST_REPORT.md`, `README.md`).

### Phase 3: Authentication & IB Verification *(Planned)*

- [ ] Argon2id registration/login, email verification token flow, password reset flow.
- [ ] Short-lived JWT access tokens + rotating opaque refresh tokens with SHA-256 hashing and reuse-detection family revocation.
- [ ] RBAC (`USER`, `IB_VERIFIED_MEMBER`, `ADMIN`, `SUPER_ADMIN`) + strict separation between IB membership and trading account permission.
- [ ] `POST /api/v1/ib/verify`, `GET /api/v1/ib/status`, admin review queue endpoints, `IBVerificationProvider` integration.
- [ ] Market data entitlement enforcement per symbol/timeframe tier.
- [ ] Immutable `AuditLog` writer for auth, role, and verification events.

### Phase 4: Custom Signal Engine & Risk Management *(Planned)*

- [ ] `Strategy` interface, owner-approved rule loader, and inactive strategy versioning.
- [ ] Broker-session-aware PDH, PDL, and MLP calculator (`(PDH + PDL) / 2`).
- [ ] Signal lifecycle engine (`PENDING` → `ACTIVE` → `TP1_HIT` / `TP2_HIT` / `SL_HIT` / `EXPIRED` / `CANCELLED`) with deduplication and zero silent repainting.
- [ ] Broker-aware Risk Calculator (`POST /api/v1/risk/estimate`) supporting `USD` & `USC`, tick size/value, contract size, min/max/step lot, spread, commission, invalid/stale guards.

### Phase 5: MT5 Integration & Bulk Trade Manager *(Planned)*

- [ ] Authorized `TradingAccountProvider` integration (demo-only first) + envelope-encrypted credential storage (`AES-256-GCM` / KMS).
- [ ] Account connect/list/get/delete, positions, orders, history, average entry price.
- [ ] Mandatory Bulk Trade workflow: request → ownership check → fresh broker state → constraint check → expiring preview → explicit confirmation → idempotent per-ticket execution → reconciliation → audit record.
- [ ] Emergency global kill-switch (`trading.global_enabled`) & live kill-switch (`trading.live_enabled = false`).
- [ ] Automated cross-tenant isolation tests (User A cannot read/modify User B).

### Phase 6: Community Ecosystem *(Planned)*

- [ ] `EconomicCalendarProvider` adapter (Trading Economics or licensed feed).
- [ ] BullMQ scheduled alerts (30m before, 5m before, on release/update) running independent of browser sessions.
- [ ] `grammY` Telegram bot linking, preferences, VIP group checks, deduplicated notification delivery log.
- [ ] Trading Journal CRUD (`GET/POST /api/v1/journal` + update/soft-delete) and Admin management APIs.

### Phase 7: Production Readiness *(Planned)*

- [ ] Full PostgreSQL + Redis + Docker Compose integration suite in CI/staging.
- [ ] Security audit, dependency audit, penetration/tenant-isolation verification.
- [ ] Sustained load test & broker-to-browser latency measurement against authorized live feed.
- [ ] Automated DB backup/restore drills, alerting rules, runbooks, rollback playbook.
- [ ] Production go-live sign-off checklist (legal, Lirunex written confirmation, user consent, live-trading explicit enablement).
