# Phase 4 Implementation Plan — Custom Signal Engine & Risk Management

**Branch:** `feature/phase-4-signal-risk-engine` (branched from updated `develop` @ `1d48da7`)  
**Status:** Planning Complete — **No unconfirmed trading strategy rules implemented**  
**Safety Baseline (Preserved):**

- `GLOBAL_TRADING_ENABLED=false`
- `LIVE_TRADING_ENABLED=false`
- `entitlements.tradeExecution=false`
- Active Market Data Provider: `MOCK` (`isSimulated: true`)

---

## 1. Phase 4 Objectives & Scope Boundaries

### In Scope (Ready to Build Without Waiting on External Rules)

1. **Broker-Session-Aware Key Levels Engine (`indicators` + `trading-core`)**
   - Compute **Previous Day High (PDH)**, **Previous Day Low (PDL)**, and **Mid-Level Price (MLP = `(PDH + PDL) / 2`)** strictly using `BrokerServer.timezone` and `tradingSessionsJson` rollover boundaries (reusing `packages/trading-core/src/trading-session.ts`).
   - Support Decimal-safe precision (`decimal.js`) with zero unsafe floating-point arithmetic.
   - Support configurable average-entry price reference helper (pure math; reads authorized position fixtures until Phase 5 MT5 integration).
   - Provide extensible Support/Resistance & Entry Zone interface hooks without hardcoding proprietary strategy heuristics.
2. **Modular Custom Signal Engine (`signals`)**
   - Clean `Strategy` interface + pluggable registry so owner-supplied rules can be plugged in safely without rewriting signal persistence, lifecycle, deduplication, or WebSocket delivery.
   - Strategy versioning backed by existing `SignalStrategyVersion` model (`requiresOwnerRules: true`, `isActive: false` by default).
   - Deterministic fixture strategy **for automated tests and dev preview only** (explicitly labeled `SIMULATED` / `TEST_FIXTURE`; forbidden in `NODE_ENV=production`).
   - Controlled signal lifecycle state machine:

     ```text
     PENDING → ACTIVE → TP1_HIT → TP2_HIT
                    └──→ SL_HIT
     PENDING / ACTIVE → EXPIRED | CANCELLED
     ```

   - Immutable `statusHistoryJson`, unique `dedupeKey` (preventing duplicate signals & notifications), `expiresAt` enforcement, and **zero silent repainting**.
3. **Broker-Aware Risk Management Calculator (`risk`)**
   - Pure Decimal calculation engine in `packages/trading-core` + `POST /api/v1/risk/estimate`.
   - Support **`USD` and `USC` (cent)** accounts, equity/balance input, risk percentage **or** fixed monetary risk, entry price, Stop Loss price, optional TP1/TP2 for Risk/Reward calculation.
   - Validate broker symbol specifications (`tickSize`, `tickValue`, `contractSize`, `minLot`, `maxLot`, `lotStep`, `accountCurrency`, `spread`, `commissionPerLot`, conversion rate when quote currency ≠ account currency).
   - Return calculation assumptions, `isMockSpec` warning flag, quote freshness indicator, and safe structured rejections for invalid prices, zero/inverted SL distance, `FEED_STALE` / `FEED_DISCONNECTED`, missing conversion rate, or unsupported symbol specifications.
4. **REST APIs & `/signals` WebSocket Namespace**
   - `GET /api/v1/signals` (paginated, filterable by `symbol`, `timeframe`, `status`, `strategyCode`, `from`, `to`)
   - `GET /api/v1/signals/:id` (signal detail + immutable status transition history + key levels)
   - `GET /api/v1/indicators/key-levels?symbol=XAUUSD` (PDH / PDL / MLP / session boundary metadata, clearly labeled `source` & `isSimulated`)
   - `POST /api/v1/risk/estimate` (validated DTO, strict Decimal math, assumptions block)
   - Activate `/signals` Socket.IO namespace (`active: true` only once implemented) for authenticated, entitled clients (`signals:snapshot`, `signals:created`, `signals:updated`), preserving existing JWT + live session + `tokenVersion` + Redis Pub/Sub revocation gates.
5. **Entitlements & Documentation**
   - Enforce `market:member:read` / IB membership policy cleanly via existing `EntitlementsService` & guards (`featureAvailability.signalEngine` & `riskCalculator` flipped to `true` only after Phase 4 implementation & tests pass; `mt5Trading` and `tradeExecution` stay `false`).
   - Update `docs/Frontend/openapi.v1.json` (`v0.3.0`), `docs/Frontend/postman_collection.json`, `docs/Frontend/FRONTEND_INTEGRATION.md`, `docs/Backend/API_CONTRACT.md`, and `docs/Backend/WEBSOCKET_PROTOCOL.md`.

### Explicitly Out of Scope / Blocked (Do NOT Implement Yet)

- **Owner's Proprietary Buy/Sell Strategy Rules:** Blocked until project owner provides formal, testable entry/SL/TP1/TP2/invalidation rules and signs off on `SignalStrategyVersion.approvedAt`.
- **Verified Lirunex Symbol Specs & `USC` Cent Conversion Conventions:** Blocked until official Lirunex specs are supplied (mock specs remain explicitly flagged `isMockSpec: true`).
- **Live Broker Timezone / DST Schedule Parity:** Configurable via `BrokerServer.timezone`; awaiting official Lirunex server clock confirmation.
- **MT5 Position Fetching / Bulk TP/SL / Trade Execution:** Deferred to Phase 5 (`GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`).
- **Telegram / BullMQ News Alerts:** Deferred to Phase 6.

---

## 2. Existing Infrastructure to Reuse (Zero Duplication)

| Existing Asset | Location | Reuse in Phase 4 |
| --- | --- | --- |
| `SignalStrategyVersion` & `Signal` models | `packages/database/prisma/schema.prisma` | Already contain `pdh`, `pdl`, `mlp`, `entryLow/High`, `stopLoss`, `tp1`, `tp2`, `averageEntryRef`, `sessionDate`, `expiresAt`, `dedupeKey`, `statusHistoryJson`, `metadataJson`, `requiresOwnerRules`, `isActive` |
| `Symbol`, `Candle`, `BrokerServer` models | `packages/database/prisma/schema.prisma` | Symbol specs (`tickSize`, `tickValue`, `contractSize`, `minLot`, `maxLot`, `lotStep`, `isMockSpec`, `tradingSessionsJson`), D1/intraday OHLC bars, session timezone |
| `Decimal` helpers & session math | `packages/trading-core/src/decimal.ts`, `trading-session.ts` | Extend with `key-levels.ts` and `risk-calculator.ts` |
| Dual repository pattern | `apps/api/src/*/*-repository.interface.ts` | Apply `Prisma*Repository` (prod default) + `Memory*Repository` (dev/test only) for signals |
| `MarketDataService` & `SymbolsService` | `apps/api/src/market-data/`, `apps/api/src/symbols/` | Live quotes, freshness/stale status (`FEED_STALE` / `FEED_DISCONNECTED`), symbol specs |
| `JwtAuthGuard`, `PermissionsGuard`, `EntitlementsService` | `apps/api/src/auth/`, `apps/api/src/permissions/` | Enforce authenticated / `IB_VERIFIED` access while keeping `tradeExecution=false` |
| `PrivateNamespacesGateway` (`/signals`) | `apps/api/src/websocket/private-namespaces.gateway.ts` | Already has JWT + live session + `tokenVersion` + Pub/Sub revocation middleware |
| `AuditService` | `apps/api/src/audit/` | Audit strategy version activation/deactivation (if admin endpoint added) & signal state transitions |

---

## 3. Proposed Module Layout

```text
packages/
├── shared-types/src/
│   ├── enums.ts             # Reuse SignalStatus; add SignalDirection, SignalSource if absent
│   └── signals-risk.ts      # SignalDto, KeyLevelsDto, RiskEstimateRequest/ResponseDto, StrategyMeta
└── trading-core/src/
    ├── key-levels.ts        # Broker-session PDH/PDL/MLP & average entry helpers (pure Decimal)
    ├── risk-calculator.ts   # USD/USC lot sizing, spread/commission, R:R, constraint validator
    └── __tests__/
        ├── key-levels.spec.ts
        └── risk-calculator.spec.ts

apps/api/src/
├── indicators/
│   ├── indicators.controller.ts
│   ├── indicators.service.ts
│   └── indicators.module.ts
├── signals/
│   ├── strategy/
│   │   ├── strategy.interface.ts
│   │   ├── strategy-registry.service.ts
│   │   └── fixtures/deterministic-fixture.strategy.ts   # Test/dev only; never active in prod
│   ├── signal-repository.interface.ts
│   ├── prisma-signal.repository.ts
│   ├── memory-signal.repository.ts
│   ├── dto/signals-query.dto.ts
│   ├── signal-lifecycle.service.ts
│   ├── signals.service.ts
│   ├── signals.controller.ts
│   └── signals.module.ts
└── risk/
    ├── dto/risk-estimate.dto.ts
    ├── risk.service.ts
    ├── risk.controller.ts
    └── risk.module.ts
```

---

## 4. Database & Migration Strategy

- Inspect `Signal`, `SignalStrategyVersion`, `Symbol`, `Candle`, and `BrokerServer` before writing any migration — existing schema already covers Phase 4 core fields.
- Only add an additive migration if needed (e.g., `signal_transitions` audit table or extra indexes for cursor pagination / `strategyVersionId` queries).
- Zero destructive DDL; test clean & upgrade migration paths in GitHub Actions PostgreSQL 16 CI.
- Seed **inactive** placeholder `SignalStrategyVersion` (`code: 'OWNER_CUSTOM_V1'`, `version: '0.0.0'`, `requiresOwnerRules: true`, `isActive: false`) — never seed active live Buy/Sell strategies.

---

## 5. Implementation Steps & Exit Criteria

1. **Step 1 — Shared Types & Pure Math (`packages/shared-types`, `packages/trading-core`):**
   - PDH/PDL/MLP calculator across timezone/DST/weekend/daily-break boundaries + average entry price helper.
   - Risk Calculator (`USD` & `USC`, fixed risk & `%` risk, lot step rounding **down** to avoid over-risking, spread/commission cost, R:R, explicit assumption disclosure).
   - Unit tests covering rounding, `USC` scaling (`1 USD = 100 USC` explicit assumption), zero/invalid SL, missing conversion rate, weekend rollover, and DST transitions.
2. **Step 2 — Strategy Interface, Lifecycle Engine & Signal Persistence (`apps/api/src/signals`):**
   - `Strategy` interface, registry, `SignalStrategyVersion` gate (`isActive && approvedAt != null` unless test fixture in non-prod).
   - Atomic lifecycle transitions with optimistic status check + immutable `statusHistoryJson` + unique `dedupeKey` (PostgreSQL `P2002` idempotent handling).
   - Deterministic fixture strategy restricted strictly to `NODE_ENV !== 'production'` (`Joi` guardrail).
3. **Step 3 — Indicators & Risk REST APIs (`apps/api/src/indicators`, `apps/api/src/risk`):**
   - `GET /api/v1/indicators/key-levels` and `POST /api/v1/risk/estimate` using DTO validation (`forbidNonWhitelisted`), live quote freshness checks (`FEED_STALE` / `FEED_DISCONNECTED` handling), and mock-spec labeling.
4. **Step 4 — Signals REST API & `/signals` WebSocket Stream:**
   - `GET /api/v1/signals`, `GET /api/v1/signals/:id` with pagination, filters, and RBAC/entitlement enforcement.
   - Redis Pub/Sub broadcast (`signals:events`) → `/signals` namespace rooms (honoring live session revocation & `IB_VERIFIED` entitlements).
   - Update `EntitlementsService` feature availability flags accurately after verification.
5. **Step 5 — Tests, Security Audit, OpenAPI v0.3.0 & Handoff:**
   - Unit tests + PostgreSQL 16 & Redis 7 E2E tests (dedupe, illegal transitions, no repainting, stale-quote rejection, `USD`/`USC` precision, unauthorized/non-IB access denial, Phase 1–3 regression).
   - Guardrails verifying `production` refuses unapproved fixture strategy, `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`.
   - Export `docs/Frontend/openapi.v1.json` (`v0.3.0`), update Postman collection, API/WS/Frontend guides, and verify 4/4 CI green before opening PR to `develop`.

---

## 6. Owner Questions to Resolve Before Strategy Activation

1. Exact Buy/Sell entry conditions, required timeframes, confirmation indicators, and session filter windows.
2. Stop Loss, TP1, TP2 formulas (fixed points, structure, ATR, or key-level ratios) and expiration rules.
3. Access policy for `GET /signals`, `GET /indicators/key-levels`, and `POST /risk/estimate` (e.g., `IB_VERIFIED` only vs `USER` preview with delayed/limited fields).
4. Official Lirunex `XAUUSD` (and cent-account) specifications (`contractSize`, `tickValue`, `lotStep`, commission, `Etc/GMT-2`/`GMT-3` DST schedule).
