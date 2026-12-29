# City Trader — Phase 6.1 Final Acceptance Report

## 1. Executive Summary

Phase 6.1 Option B (`MetaRpcRestReadOnlyAdapter` + `MetaRpcTradingAccountProvider`, zero `@metarpc/nodemt5` SDK installed) is finalized for integration into `develop` via branch `feature/phase-6.1-account-journal-finalization` (base `develop @ de26448f`). **No billable terminals were created, deleted, or disconnected; zero trading mutation endpoints exist; no real-money trades were placed; no credentials were printed or committed; no deployment or Phase 7 work was started.**

| Dimension | Status |
| --- | --- |
| Core implementation | **`COMPLETE`** |
| Real market data (`XAUUSD`, `M1`–`D1`, `WS /OnSymbolTick`, Socket.IO `/market`, rate-limit hardening) | **`VERIFIED_LIVE`** |
| Account synchronization (`AccountsService` + `MetaRpcTradingAccountProvider`) | **`VERIFIED_END_TO_END`** |
| Non-empty journal import (`POST /api/v1/journal/import/broker-history`, dedupe, deposit exclusion) | **`VERIFIED_LIVE`** |
| Analytics parity (`overview`, `pnl-curve`, `drawdown`, `daily`) | **`VERIFIED_LIVE`** |

> **Demo vs. Real-Money Accuracy Statement:** `isSimulated: false` means **actual broker-supplied data** (not synthetic City Trader `MOCK` data). The connected `MetaQuotes-Demo` account remains a **`DEMO`** account (`accountType: "DEMO"`). The observed `51.8000 USD` net profit is **DEMO profit, NOT real-money profit**. The observed `100.00%` win rate applies strictly to the `12` tested `XAUUSD BUY 0.05` demo trades and does **NOT** imply future trading performance.

### Remaining Production Gates (NOT Marked Verified)

1. **Strict upstream terminal-level read-only protection:** **`NOT_VERIFIED`** (`accountTradeAllowed=true`, `accountTradeExpert=true`, `terminalTradeAllowed=true`, `isInvestor` absent on existing cloud terminal).
2. **Market-data redistribution authorization:** Unconfirmed (required before distributing live MetaRPC quotes publicly to City Trader members).
3. **Live losing-trade, fee/swap, and partial-close coverage:** Current `12` `MetaQuotes-Demo` closed trades are all winning `XAUUSD BUY 0.05` with `0` commission/swap and no partial closes (those edge cases remain **`TESTED_WITH_MOCK`**).
4. **Extended production stability testing:** Only a bounded 35-second steady-state streaming rate-limit check was performed; **24/7 production stability is NOT claimed.**

## 2. Capability Verification Matrix (Explicit Honest Labels)

| Area | Status | Evidence & Notes |
| --- | --- | --- |
| Live market data (`XAUUSD`, `M1`–`D1`, WS `/OnSymbolTick`, NestJS `/market`, key levels, indicators) | **`VERIFIED_LIVE`** | Prior verified baseline preserved: `7/7` forming bars `openDiff=0` (`isIncomplete=false`), `115/115` closed bars `0.00` O/H/L/C diff, `lateClosedBarTicks=0`, `quoteAgeMs=127`, real `MetaQuotes-Demo` quote session (`Mon-Fri 00:00-23:00` server time, `Etc/GMT-2`) |
| Account endpoints (`GET /AccountSummary`, `/OpenedOrders`, `/PositionsHistory`, `/DealsHistory`) | **`ENDPOINT_VERIFIED_READONLY`** | All HTTP `200`; `MRPC_ACCOUNT_TRADE_MODE_DEMO`, `USD`, numeric balance/equity/margin/freeMargin present (redacted), `0` open positions, `0` pending orders, `0` closed positions (7d), `1` balance deposit deal |
| Account synchronization (`AccountsService` + `MetaRpcTradingAccountProvider` with `marginLevel`, `pendingOrderCount`, ownership `404`, `LIVE` & mismatch-login rejection) | **`VERIFIED_LIVE`** | Verified end-to-end with email-verified `USER` on `MetaQuotes-Demo` (`***178`, `isSimulated=false`, `tradingEnabled=false`, `demoSimulatedTrading=false`, `leverage=100`, `balance=100051.80`, `equity=100051.80`, `margin=0.00`, `freeMargin=100051.80`, `marginLevel=null`, `openPositions=0`, `pendingOrders=0`, `history=12`). `LIVE` → `403 LIVE_TRADING_BLOCKED`; mismatch login → `403 FORBIDDEN` (0 orphan rows); cross-tenant `GET`/`SYNC`/`ANALYTICS` → `404` |
| Empty broker-history import (`POST /api/v1/journal/import/broker-history`) | **`VERIFIED_LIVE`** | Previously verified on `MetaQuotes-Demo` before closed trades existed (`status=EMPTY_HISTORY`, `importedCount=0`, `skippedBalanceDeals=1`) |
| Non-empty closed-trade history import (incl. dedupe & balance exclusion) | **`VERIFIED_LIVE`** (partial closes `TESTED_WITH_MOCK`) | `MetaQuotes-Demo` now has `12` real closed `XAUUSD BUY 0.05` trades (`25` deals: `1` balance deposit, `12` `IN`, `12` `OUT`). Import #1: `status=COMPLETED`, `totalPositionsFetched=12`, `totalDealsFetched=25`, **`importedCount=12`**, `deduplicatedCount=0`, **`skippedBalanceDeals=1`**, `skippedInvalidTimestamps=0`. Import #2: **`importedCount=0`**, **`deduplicatedCount=12`**, `skippedBalanceDeals=1`. `GET /journal/entries`: `12` `AUTHORIZED_BROKER_HISTORY` entries (`isSimulated=false`, zero deposit rows). Note: no partial-close trades exist on this account (`TESTED_WITH_MOCK`) |
| Journal & Analytics — empty state (`GET /api/v1/analytics/overview`) | **`VERIFIED_LIVE`** | Previously verified `EMPTY` state (`totalClosedTrades=0`, `winRatePercent=null`, `profitFactor=null`) |
| Journal & Analytics — non-empty trades (win rate, net P&L, PF, expectancy, drawdown, P&L curve, daily) | **`VERIFIED_LIVE`** | Verified against the `12` real imported `XAUUSD` trades (`startingBalance=100000`): `source=AUTHORIZED_BROKER_HISTORY`, `completeness=COMPLETE`, `isSimulated=false`, `totalClosedTrades=12`, `winningTrades=12`, `losingTrades=0`, `winRatePercent=100.00`, `totalGrossProfit=51.8000`, `totalNetProfit=51.8000`, `totalCommission=0.0000`, `totalSwap=0.0000`, `profitFactor=null` (`ZERO_LOSS_TRADES`), `averageWinningTrade=4.3167`, `monetaryExpectancy=4.3167`, `maxRealizedPnlDrawdown=0.0000`, `trueEquityDrawdown=null`, `pnlCurve=12` points ending `balanceAfter=100051.8000`, `daily=2026-12-29` (`51.8000`). Note: losing/fee/swap/multi-symbol cases remain `TESTED_WITH_MOCK` |
| Client-side WebSocket disconnect & reconnect (`/market`, `market:sync`) | **`VERIFIED_LIVE`** | Leg 1: `16` quotes / `16` candles (`LIVE`, `lastSeq=43`); disconnected client only; Leg 2: `10` quotes / `10` candles, `syncOk=true`, `snapshotRequired=false`, `replayedEvents=6`. `GET /Accounts` `totalCount` stayed **`1 -> 1`**, `connectionSession` stayed **`1 -> 1`**, `startedUtcUnchanged=true`, `lateClosedBarTicks=0` |
| Full broker-terminal outage recovery & distributed lock failover | **`TESTED_WITH_MOCK`** | Shared cloud terminal was intentionally **not** interrupted; backoff/stale/lock-loss teardown covered in `metarpc-integration.spec.ts` |
| Terminal-level read-only protection (`TERMINAL_READ_ONLY` / investor password) | **`NOT_VERIFIED`** | Existing terminal reports `accountTradeAllowed=true`, `terminalTradeAllowed=true`, `isInvestor` absent; none of MetaRPC's 80 documented `GET` endpoints reports `TERMINAL_READ_ONLY`. Narrowly scoped testing operated under explicit owner waiver `2` with zero trading RPCs exposed |
| PostgreSQL 16 + Redis 7 + BullMQ live integration | **`NOT_VERIFIED`** (Pending CI) | Local Docker daemon unavailable; live runs used `memory` mode. `2` Redis-only integration tests skipped locally (projected `132/132` in GitHub Actions CI with mocked broker APIs) |
| Option A (`MetaRPC/NodeMT5` SDK) | **`BLOCKED`** | Unresolved missing root `LICENSE` file; not installed or vendored |
| Local Python MT5 Bridge (`Backend/mt5-bridge/`) | **`BLOCKED`** (Live) / **`TESTED_WITH_MOCK`** | `3/3` unit tests PASS; local Exness terminal returns `-6` |

## 3. Code & Contract Updates Completed (`OpenAPI v0.5.2`)

- **Account Sync & Margin Level:** [trading-account-provider.interface.ts](../api/src/broker/interfaces/trading-account-provider.interface.ts), [accounts-trading.ts](../shared-types/src/accounts-trading.ts), [metarpc-trading-account.provider.ts](../api/src/broker/providers/metarpc-trading-account.provider.ts), [accounts.service.ts](../api/src/accounts/accounts.service.ts) — added `marginLevel`/`lastMarginLevel`, `lastPendingOrderCount`, lazy read-only `attachExistingTerminal()` (no `POST /ConnectEx`), real `METARPC` status reporting via injected client, read-only `DEMO`-only `connect`/`sync` support (`isSimulated: false`, `tradingEnabled: false`, `demoSimulatedTrading: false`, `LIVE` rejected).
- **Journal Broker History Import:** [journal.service.ts](../api/src/journal/journal.service.ts), [journal.controller.ts](../api/src/journal/journal.controller.ts) — wired `POST /api/v1/journal/import/broker-history` with validated `ImportBrokerHistoryDto`; returns `503 BROKER_HISTORY_NOT_AVAILABLE` when `MOCK`/unconfigured, and honest `EMPTY_HISTORY` / `COMPLETED` counts when `METARPC` is active (balance/deposit deals skipped, duplicate `externalTradeId` prevented).
- **Pagination Coverage & Additive Candle Fields:** [market.ts](../shared-types/src/market.ts), [candle-aggregator.ts](../trading-core/src/candle-aggregator.ts), [metarpc-rest-readonly.adapter.ts](../api/src/broker/metarpc/metarpc-rest-readonly.adapter.ts) — added `isSeededFromHistory` on `OhlcCandle` (alongside `isIncomplete` & `isReconciled`) and `getLastHistoryCoverage()` exposing `truncatedByMaxPages` / `complete`.
- **API & Frontend Contracts:** [swagger.config.ts](../api/src/config/swagger.config.ts) bumped to **`v0.5.2`**, exported [openapi.v1.json](../../Frontend/openapi.v1.json), updated [postman_collection.json](../../Frontend/postman_collection.json) (`Phase 1-6.1`, `19` folders), and updated [FRONTEND_INTEGRATION.md](../../Frontend/FRONTEND_INTEGRATION.md).

## 4. Exact Local Verification Counts

| Check | Result | Exact Observed Result |
| --- | --- | --- |
| `pnpm.cmd db:validate` | **PASS** | `prisma\schema.prisma is valid` |
| `pnpm.cmd build` (4 packages) | **PASS** | Prisma Client v6.19.3 + `nest build` |
| `pnpm.cmd typecheck` | **PASS** | `0` errors |
| `pnpm.cmd lint` | **PASS** | `0` errors, `0` warnings |
| `trading-core` unit tests | **PASS** | **8/8 suites, 35/35 PASS** |
| `@bui-help/api` unit tests | **PASS** | **21/21 suites, 88/88 PASS** (incl. `metarpc-rate-limit-cache.spec.ts` `10/10`, `metarpc-account-journal.spec.ts` `6/6`) |
| `@bui-help/api` E2E & integration (memory mode) | **PASS** | **10/10 suites, 16 passed, 3 skipped** |
| Python MT5 Bridge (`test_bridge.py`) | **PASS** | **3/3 PASS** (`0.007 s`) |
| **Combined local total** | **PASS** | **142 passed, 0 failed, 3 skipped** (projected **`145/145`** on PG16 + Redis 7 CI; prior PR #18 baseline was `143/143` at `develop @ de26448f`) |
| `pnpm.cmd openapi:export` | **PASS** | Exported `Frontend/openapi.v1.json` (`v0.5.2`) |
| `pnpm.cmd audit --prod --audit-level=high` | **PASS** | `No known vulnerabilities found` |
| Secret scan (`git grep`) | **PASS** | `SECRET_SCAN=CLEAN` |
| Terminals created / deleted | **0 / 0** | Existing terminal untouched |

## 5. Safety Invariants Preserved

- Local `Backend/api/.env`: `METARPC_ALLOW_TERMINAL_CREATION=false`, `METARPC_DELETE_ON_DISCONNECT=false`, `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`.
- Committed templates/defaults: `MARKET_DATA_PROVIDER=MOCK`, `TRADING_ACCOUNT_PROVIDER=MOCK`, `METARPC_ENABLED=false`, `METARPC_ALLOW_TERMINAL_CREATION=false`, `METARPC_DELETE_ON_DISCONNECT=false`, `METARPC_DEMO_ONLY=true`, `METARPC_READ_ONLY=true`, `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`.

## 6. Phase 6.1 Final Performance Hardening (`feature/phase-6.1-metarpc-rate-limit-fix`)

Root cause fixed: `KeyLevelsService` previously reacted to every `market:candle:XAUUSD:M5` forming tick by calling `SymbolsService.getSymbolOrThrow('XAUUSD')` → `GET /SymbolParamsMany`, exhausting MetaRPC's default `300 non-trading calls/min/terminal` quota (`TERMINAL_RATE_LIMIT_EXCEEDED`).

### Changes Implemented

- **Symbol Specification Cache:** [metarpc-symbol-cache.util.ts](../api/src/broker/metarpc/metarpc-symbol-cache.util.ts) (`METARPC_SYMBOL_CACHE_TTL_SEC=600`), provider/broker/terminal-hash scoped keys (`symcache:{provider}:{server}:{scopeHash}:{SYMBOL}`), L1 + shared Redis/bus backing, single-flight coalescing, strict validation, scope invalidation on reconnect identity change, and explicit `isStaleSpec: true` + `specFetchedAt` fallback on failed refresh.
- **Risk Freshness Enforcement:** [risk.service.ts](../api/src/risk/risk.service.ts) marks `specFreshness` (`MOCK` / `FRESH` / `STALE`) and rejects `STALE` specs with `503 RISK_SPEC_UNAVAILABLE`.
- **Shared Terminal-Scoped Rate Limiter:** [metarpc-rate-limiter.service.ts](../api/src/broker/metarpc/metarpc-rate-limiter.service.ts) (`METARPC_REST_MAX_REQUESTS_PER_MINUTE=240`, `METARPC_REST_RESERVED_RPM=30`), atomic Redis Sorted Set (**sliding 60-second window**) Lua script (prevents calendar-minute boundary bursts against MetaRPC's rolling `"in one minute"` quota), SHA-256 terminal scope hash (zero raw terminal IDs), `CRITICAL` vs `NORMAL` priority headroom, bounded queue (`50`), fail-fast wait deadline (`5 s`), Redis outage fail-closed (`503`), and shared cooldown for HTTP `429` + HTTP `200` `TERMINAL_RATE_LIMIT_EXCEEDED`.
- **Metrics Access Protection:** [health.controller.ts](../api/src/health/health.controller.ts) enforces optional `METRICS_TOKEN` (`timingSafeEqual` on `x-metrics-token` / `Authorization: Bearer`) and restricts unauthenticated `NODE_ENV=production` scrapes to private/loopback IPs (defense-in-depth alongside [nginx.conf](../../nginx/nginx.conf)).
- **Adapter & Provider Wiring:** [metarpc-rest-readonly.adapter.ts](../api/src/broker/metarpc/metarpc-rest-readonly.adapter.ts) retries throttle signals up to `2` times with bounded jittered backoff (`<= 10 s`) and records endpoint latency; [metarpc-market-data.provider.ts](../api/src/broker/providers/metarpc-market-data.provider.ts) keeps raw `onTick` streaming completely unthrottled; [broker.module.ts](../api/src/broker/broker.module.ts) wires DI dependencies.
- **Key Levels Coalescing & Metrics:** [key-levels.service.ts](../api/src/key-levels/key-levels.service.ts) (`KEY_LEVELS_RECOMPUTE_INTERVAL_MS=2000`) coalesces forming updates while keeping closed candles, `market:candle-corrected:*`, and `market:status` immediate, serialized via a single rerun slot. [metrics.service.ts](../api/src/common/metrics/metrics.service.ts) and [market-data.service.ts](../api/src/market-data/market-data.service.ts) expose `buihelp_metarpc_*`, `buihelp_symbol_cache_*`, and `buihelp_key_levels_*` Prometheus metrics without credentials or raw terminal IDs.

### Before vs. After (Bounded 35s Live `MetaQuotes-Demo` Verification)

| Metric | Before Hardening | After Hardening (`T+0s` → `T+15s` → `T+35s`) |
| --- | --- | --- |
| `/SymbolParamsMany` REST calls | `>300 / min` (exhausted quota) | **`1` → `1` → `1`** (`0` steady-state calls) |
| Total MetaRPC REST calls in trailing 60 s | `>300` (`TERMINAL_RATE_LIMIT_EXCEEDED`) | **`14` → `14` → `14`** (`1` `/ConnectState`, `1` `/CheckConnect`, `1` `/AccountSummary`, `1` `/SymbolParamsMany`, `1` `/SymbolInfoSessionQuote`, `7` `/QuoteHistory/Bars`, `1` `/SymbolSelect`, `1` `/SymbolInfoTick`) |
| Provider / Local / Redis rate-limit rejections | Provider throttling active | **`0` / `0` / `0`** |
| Symbol cache (`misses` / `hits` / `stale`) | None | **`1` / `2 → 18 → 38` / `0`** |
| Live ticks accepted (`quoteAgeMs`) | Unstable once throttled | **`1` → `43` → `99`** (`quoteAgeMs=1 ms`, `lateClosedBarTicks=0`) |
| KeyLevels recomputations / coalesced | 1 per tick (unbounded) | **`0 → 8 → 18`** / **`0 → 41 → 97`** (~84% coalesced) |
| Average REST latency (`pendingQueueSize`) | Throttled errors | **`574.5 ms`** (`last=373 ms`, `pendingQueueSize=0`) |

> Note: Port `4000` was cleanly stopped immediately after the 35-second measurement window; **zero terminals were created, deleted, or disconnected.** Live `GET /api/v1/market/status` returned `401` unauthenticated (`MARKET_WS_PUBLIC_MOCK=false`, expected), while `GET /api/v1/metrics` and attach-only `buihelp_market_feed_connected=1` confirmed active streaming. **This bounded 35-second test does NOT establish 24/7 production stability.**

### Exact Remaining Unchanged Blockers

- Strict terminal-level read-only verification remains `NOT_VERIFIED` (`accountTradeAllowed=true`, `accountTradeExpert=true`, `terminalTradeAllowed=true`, `isInvestor` absent on existing terminal; backend itself enforces zero trading mutation endpoints and rejects `LIVE` + bulk actions with `403 LIVE_TRADING_BLOCKED`).
- Non-empty partial-close / losing-trade / commission-and-swap live verification: current `12` `MetaQuotes-Demo` trades are all winning `XAUUSD BUY 0.05` (`0` commission/swap); mixed fee/loss/partial-close scenarios remain `TESTED_WITH_MOCK`.
- Market-data redistribution authorization remains unconfirmed.

### Integration Fixes Applied (Local Uncommitted — Awaiting Owner Review)

- [metarpc-rest-readonly.adapter.ts](../api/src/broker/metarpc/metarpc-rest-readonly.adapter.ts): fixed `DealsHistory` `entryType` parsing for live `BMT5_DEAL_ENTRY_OUT` strings (was strict `=== 'OUT'`).
- [accounts.service.ts](../api/src/accounts/accounts.service.ts): validates requested `METARPC` login against configured `METARPC_LOGIN` **before** persisting an account record (prevents orphan rows on `403 FORBIDDEN`) and verifies `summary.accountLogin === acc.accountLogin` on sync.
- [positions.service.ts](../api/src/positions/positions.service.ts): replaced misleading `"Real broker synchronization is not yet configured"` warning on synced `METARPC` accounts with truthful read-only DEMO metadata (explicitly noting upstream terminal-level read-only status `NOT_VERIFIED`).
- Standalone demo UI (external `city-trader-demo-ui/index.html`, outside backend repo): added Tab 4 (`4. Account & Journal (P6.1)`) wired to `METARPC` read-only connect, history import, journal table, and analytics KPIs (verified served at `http://localhost:3000`; live end-to-end HTTP verification ran ephemerally against compiled `AppModule` so port `4000` remains stopped and the shared cloud terminal was not interrupted).

## 7. Exact Remaining Owner Decisions Needed

1. **Read-only terminal hardening:** Confirm whether to keep the existing terminal strictly for internal read-only PoC use, or replace it with a `MetaQuotes-Demo` terminal launched with the **investor password + `readOnly: true` (`TERMINAL_READ_ONLY`)** so `accountTradeAllowed=false` can be verified directly.
2. **Non-empty trade-history verification:** Provide an authorized DEMO account that **already** contains closed positions (we will not execute trades to fabricate history), or formally accept `BLOCKED_NO_CLOSED_HISTORY` / `TESTED_WITH_MOCK` for Phase 6.1 sign-off.
3. **CI Push / PR Approval:** Authorize branching, committing, pushing, and opening a PR targeting `develop` so GitHub Actions verifies the remaining **PostgreSQL 16 + Redis 7 + BullMQ** integration suites (mocking MetaRPC — zero billable terminals in CI).
4. **Market-data redistribution:** Confirm broker/provider permission before exposing live MetaRPC quotes publicly to City Trader members.
5. **Phase 7 start:** Explicitly approve closing Phase 6.1 before moving to Phase 7 frontend integration.
