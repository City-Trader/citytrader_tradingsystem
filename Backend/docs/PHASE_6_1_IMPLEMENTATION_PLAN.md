# City Trader — Phase 6.1 Implementation Plan: MetaRPC NodeMT5 Read-Only Integration

> **Status:** `PROVIDER_INDEPENDENT_IMPLEMENTED_PENDING_LICENSE_AND_POC` — Provider-independent interfaces, read-only `MetaRpcMarketDataProvider`, extensible read-only `MetaRpcTradingAccountProvider`, distributed terminal lock, DST-safe timestamp verifier, history/journal normalization helpers, additive `METARPC` enum migration, config validation, and mock-based automated tests are implemented locally. **No `@metarpc/nodemt5` dependency is installed, no MetaRPC terminal is created, and no broker account is connected** pending upstream `LICENSE` review and explicit owner approval.
>
> **Community / Platform Name:** City Trader (internal npm workspace scopes `@bui-help/*` retained only where existing package names require it).

---

## 1. Baseline & Branch Context

- **Repository:** `City-Trader/citytrader_tradingsystem`
- **New feature branch:** `feature/phase-6.1-metarpc-integration`
- **Base `develop` HEAD:** `f89533bee1b27a47c0e3e23151afdfb187e31eb4` (PR #13 merge commit — Phase 6 completion report finalized after PR #12 merge commit `8de245a8c3936d288add783897fad9b6afabacd3`)
- **Verified Phase 6 baseline (PR #12 post-merge CI run `52485806839` & PR #7 run `52485820300`):**
  - 5/5 GitHub Actions jobs PASS
  - 99/99 combined tests PASS (`trading-core` 31, `@bui-help/api` unit 49, live PG16 + Redis 7/BullMQ E2E/integration 16, Python MT5 Bridge 3)
  - OpenAPI `v0.5.0` — 109 paths / 117 operations
  - `pnpm audit --prod`: no known vulnerabilities; Trivy: 0 vulnerabilities (`pnpm-lock.yaml`), 0 misconfigurations (`Backend/api/Dockerfile`)
- **PR #13 (docs-only):** [PR #13](https://github.com/City-Trader/citytrader_tradingsystem/pull/13) — CI run `52487568734` **5/5 PASS**, merged via merge commit `f89533bee1b27a47c0e3e23151afdfb187e31eb4`; post-merge `develop` CI runs `52488213491` (`push`) **5/5 PASS** and `52488222622` (`pull_request` on open PR #7) **5/5 PASS**.
- **`main` branch:** Untouched at `f049c5686484a8a323b7d578cdf9e73d88679e8c`. PR #7 (`develop` → `main`) remains **open**.
- **Pre-existing local diff preserved:** `Backend/docs/phases/PHASE_4_COMPLETION_REPORT.md` (CRLF-only; untouched).

---

## 2. Non-Negotiable Safety & Product Constraints

1. **Default provider remains `MOCK`:** `MARKET_DATA_PROVIDER=MOCK` and `TRADING_ACCOUNT_PROVIDER=MOCK` remain committed defaults.
2. **All real trading disabled:**
   - `GLOBAL_TRADING_ENABLED=false`
   - `LIVE_TRADING_ENABLED=false`
   - `tradeExecution=false`
3. **Zero broker execution:** Phase 6.1 must **never** call or expose `placeOrder`, `modifyOrder`, `closeOrder`, `checkOrder`, or any trade-mutating RPC from `@metarpc/nodemt5`.
4. **No `REAL` / `CENT_LIVE` account connections:** Hard reject any connected account whose reported `AccountInfo.tradeMode` is not `'DEMO'` (or explicitly allow-listed `'CONTEST'` if approved; default strictly `'DEMO'` only).
5. **No unapproved billable MetaRPC terminals:** Never call `MT5Account.openDemoAccount()` automatically and never call `connect()` in automated tests, CI, or startup without explicit owner opt-in flags (`METARPC_ENABLED=true`, `METARPC_ALLOW_TERMINAL_CREATION=true`).
6. **Zero secrets in Git / logs / OpenAPI / errors:** Store MetaRPC API key, terminal GUID, and broker credentials exclusively via environment variables (server market-data feed) or `CredentialVaultService` AES-256-GCM envelopes (per-user read-only linked demo accounts).
7. **No IB / Lirunex Partner API dependency:** Preserve the independent `VIP_MEMBER` role model and deprecated `/api/v1/ib/*` endpoints from Phase 6.
8. **Preserve `Backend/mt5-bridge/`:** The existing Windows Python MT5 Bridge stays intact and untouched as an independent `MT5_BRIDGE` provider option.
9. **Honest labeling:** Never silently fall back from `METARPC` to `MOCK` or label `MOCK` prices as `LIVE`. Disconnected/stale feeds must report `DISCONNECTED` / `STALE` / `DELAYED` / `MARKET_CLOSED` accurately.

---

## 3. Official MetaRPC NodeMT5 Audit Findings

Verified directly against `https://github.com/MetaRPC/NodeMT5`, `https://metarpc.github.io/NodeMT5/`, and `https://mrpc.pro/start/api` on `2026-12-29`:

### 3.1 SDK Identity, Pinning & Supply-Chain Findings

| Item | Verified Value / Finding | Risk & Mitigation |
| --- | --- | --- |
| Package name & version | `@metarpc/nodemt5` `1.0.0` | Not published to npm registry; must install from GitHub. |
| Inspected `main` commit | `fe80dbe9ced1fbec16a1c60d3ecd58ee19fde0b2` (`2026-12-17T04:59:53Z`) | Pin exact commit SHA, **never** a floating branch ref. |
| Repository root `LICENSE` | **Absent** (`license: null` on GitHub API), though `package.json` states `"license": "MIT"` | Flag for owner/legal confirmation before production redistribution. |
| Runtime dependencies | `@grpc/grpc-js@^1.12.0`, `google-protobuf@^3.21.4`, `ws@^8.23.1` | Check `pnpm audit` + Trivy compatibility (`google-protobuf` 3.x CVEs) and TypeScript strict compatibility (`main: src/index.js`, `types: src/index.ts`). |
| Docker Alpine compatibility | `Backend/api/Dockerfile` (`node:22-alpine`) has **no `git`** installed | Do **not** use `git+https://` blindly; evaluate `codeload` tarball URL pinned to SHA with `pnpm` integrity hash (works over HTTPS without `git`), or confirm Dockerfile `deps` stage impact before committing lockfile. |

### 3.2 Architecture & Protocol Summary

Three-layer SDK over TLS gRPC (`mt5.mrpc.pro:443`):

- `MT5Account` (low-level gRPC client, generated stubs under `@metarpc/nodemt5/package/`).
- `MT5Service` (typed facade — **recommended integration layer** for Phase 6.1 read-only adapters).
- `MT5Sugar` (high-level trading helpers — **do not use** in Phase 6.1).

Key RPCs & SDK signatures confirmed in `src/MT5Service.d.ts`, `src/MT5Account.d.ts`, and `package/*_grpc_pb.js`:

| Capability | Confirmed SDK Method | Underlying gRPC Path / Notes |
| --- | --- | --- |
| Connect / session reuse | `MT5Service.connect(ConnectOptions)` | `/mt5_term_api.Connection/ConnectEx` (preferred by server name) or `Connect` (host:port). Supports `id` (GUID via `MT5Account.uuid5`), `name`, `expiration` (minutes; avoid `0` infinite in POC). |
| Disconnect / channel close | `disconnect(deleteOnDisconnect?: boolean)` / `close()` | `close()` closes only the gRPC channel (keeps terminal running & billable!); `disconnect(true)` stops/deletes terminal. |
| Account summary | `getAccountSummary(): Promise<AccountInfo>` | Returns `login`, `currency`, `balance`, `equity`, `credit`, `margin`, `freeMargin`, `marginLevel`, `leverage`, `name`, `server`, `company`, `tradeMode` (`'DEMO' \| 'CONTEST' \| 'REAL' \| 'UNKNOWN'`), `tradeModeCode`, `serverTime`, `serverTimeUtc?`, `utcServerShiftMinutes`. |
| Symbol specifications | `getSymbolParams(symbol)` / `getSymbolParamsMany()` | Returns `digits`, `point`, `contractSize`, `tickSize`, `tickValue`, `volumeMin`, `volumeMax`, `volumeStep`, `volumeLimit`, `swapLong`, `swapShort`, `stopsLevel`, `freezeLevel`, `currencyBase`, `currencyProfit`, `currencyMargin`, etc. |
| Symbol sessions | `getSymbolSessionQuote(symbol, dayOfWeek, idx)` / `getSymbolSessionTrade(...)` | Returns `{ from, to }` epoch seconds in server timezone. |
| Market Watch sync | `ensureSymbol(symbol, waitMs?)`, `symbolSelect(symbol, select?)`, `isSymbolSynchronized(symbol)` | Required before trusting fresh quotes (`bid`/`ask` may be `0` until synchronized). |
| Latest tick | `getSymbolTick(symbol): Promise<Quote>` | `time` is epoch **ms** (UTC when reported). |
| Live tick stream | `streamTicks(symbols, cb, onError): Subscription` | `/mt5_term_api.SubscriptionService/OnSymbolTick` — server stream returning `Subscription { unsubscribe(): void }`. Unexpected stream end invokes `onError` with `MrpcError`. |
| Historical OHLC bars | `priceHistory(symbol, timeframe, { from?, to?, maxBars? }): Promise<Bar[]>` | `/mt5_term_api.QuoteHistory/Bars` — `Bar.time` is server timezone sec, optional `timeUtc` is UTC sec. |
| Open positions & pending orders | `getOpenedOrders()` / `getPositions()` / `getOpenedTickets()` | `/mt5_term_api.AccountHelper/OpenedOrders` — exposes both server time and optional `openTimeUtc`. |
| Closed positions history | `getPositionsHistory(from, to, { sort?, page?, perPage? })` | `/mt5_term_api.AccountHelper/PositionsHistory` — **CRITICAL:** filters by position **open time** (not close time!) in server time. |
| Orders & deals history | `getOrderHistory(from, to, { sort?, page?, perPage? })` | `/mt5_term_api.AccountHelper/OrderHistory` (`AllHistoryOrders` / `DealsHistory` also in protobuf). |
| Auth & read-only notes | API Key header (`apikey` metadata) + broker login/password/server | Use broker **investor password** wherever supported so the broker itself rejects trading commands. Verify investor-password behavior with Lirunex/demo server during gated POC. |
| Commercial pricing (mrpc.pro) | Reported ~$4/terminal/month pay-as-you-go (0 base minimum), optional ~$3/month Dedicated CID; web console offers limited sandbox trial (reported ~6 hours) | Treat pricing as indicative only — owner must confirm live billing terms in `mrpc.pro` portal before creating any terminal. |

---

## 4. Existing Repository Integration Audit

| File / Area | Current State | Phase 6.1 Action |
| --- | --- | --- |
| `database/prisma/schema.prisma` | `MarketDataProviderType` has `MOCK`, `LIRUNEX_OFFICIAL`, `METAAPI`, `MT5_BRIDGE`. `JournalEntrySource` already includes `AUTHORIZED_BROKER_HISTORY`. `JournalEntry.externalTradeId` already exists. | Additive migration adding `METARPC` to `MarketDataProviderType`. Reuse `BrokerServer`, `BrokerAccount`, `Candle`, `PositionSnapshot`, `JournalEntry` without destructive changes. |
| `Backend/shared-types/src/enums.ts` | Mirrors `MarketDataProviderType` without `METARPC`. | Add `METARPC = 'METARPC'` and document additive enum update. |
| `Backend/api/src/broker/broker.module.ts` | Switches `MARKET_DATA_PROVIDER` and `TRADING_ACCOUNT_PROVIDER` on `MOCK`, `LIRUNEX_OFFICIAL`, `METAAPI`, `MT5_BRIDGE`. | Add `METARPC` branch wired to read-only `MetaRpcMarketDataProvider` and read-only `MetaRpcTradingAccountProvider` (fallback to unconfigured fail-closed stub when `METARPC_ENABLED=false` or credentials absent). |
| `Backend/api/src/broker/interfaces/market-data-provider.interface.ts` | Clean contract (`connect`, `disconnect`, `getHealth`, `getSymbols`, `getSymbol`, `getTradingSession`, `getHistoricalCandles`, `getLatestQuote`, `subscribeTicks`, `unsubscribeTicks`, `onTick`, `onConnectionChange`). | Reuse unchanged. `MarketDataService` already handles tick normalization, candle aggregation, reconnect backfill, stale/delayed/disconnected states, and `isSimulated` isolation. |
| `Backend/api/src/broker/interfaces/trading-account-provider.interface.ts` | Includes read methods + `modifyPositionTpSl` / `closePosition`. | Reuse unchanged; `MetaRpcTradingAccountProvider` implements `supportsLiveTrading = false` and throws `403 LIVE_TRADING_BLOCKED` on all mutation methods. |
| `Backend/api/src/accounts/accounts.service.ts` | Rejects all non-`MOCK` providers with `503 PROVIDER_NOT_CONFIGURED`. | Gate `METARPC` linking behind `METARPC_ENABLED=true` + demo-only check + investor-password notice + AES-256-GCM storage via `CredentialVaultService`. |
| `Backend/api/src/positions/positions.service.ts` | `refresh` and `pendingOrders` only run for `acc.isSimulated`. | Allow **read-only** `syncAccount` / `getOpenPositions` / `getPendingOrders` / `getHistory` for verified `METARPC` demo accounts while keeping `isSimulated: false` and execution blocked. |
| `Backend/api/src/journal/journal.service.ts` | `assertBrokerHistoryUnavailable()` throws `503 BROKER_HISTORY_NOT_AVAILABLE`. | Keep `503` when no authorized `METARPC` account is verified; evaluate mapping `getPositionsHistory` / `getOrderHistory` → `JournalEntrySource.AUTHORIZED_BROKER_HISTORY` in Sub-phase 6.1E. |
| `Backend/api/src/config/env.validation.ts` & `app-config.service.ts` | Contains `LIRUNEX_*`, `METAAPI_*`, `MT5_BRIDGE_*`. | Add `METARPC_*` env vars with strict production validation and safe defaults (`METARPC_ENABLED=false`, `METARPC_ALLOW_TERMINAL_CREATION=false`). |
| `Backend/mt5-bridge/` | Read-only Windows Python MT5 Bridge (`3/3` CI tests). | **Zero changes.** Preserve alongside `MOCK` and `METARPC`. |
| `Backend/api/src/permissions/` & `membership/` | Independent `VIP_MEMBER` role (no IB gate). | **Zero changes.** Keep `VIP_MEMBER`, `/signals`, and Telegram VIP sync independent of broker/MetaRPC. |

---

## 5. Timestamp, Symbol & Financial Precision Design

1. **Strict UTC Timestamp Normalization:**
   - **Ticks (`Quote.time`):** Epoch **ms**. Reject/flag ticks with `ask < bid`, `bid <= 0`, future timestamps beyond clock tolerance, or stale timestamps (mirroring the existing `TickNormalizer`).
   - **Bars (`Bar`):** Prefer `timeUtc * 1000` whenever present. If `timeUtc` is absent, convert using `AccountInfo.utcServerShiftMinutes` (`utcSec = bar.time - utcServerShiftMinutes * 60`) — **never** subtract hardcoded offsets and never double-convert! Log and record whether `timeUtc` was broker-reported or shift-derived.
   - **Closed Positions & Deals (`HistoryPosition` / `HistoryDeal`):** Prefer `openTimeUtc` / `closeTimeUtc` / `timeUtc`. Store source timezone offset metadata alongside UTC timestamps.
2. **Symbol Mapping:**
   - Configure explicit `METARPC_SYMBOL_MAP_JSON` (e.g., `{"XAUUSD":"XAUUSDm"}` or broker-specific suffix discovered via `getSymbolParamsMany()`), mirroring `MT5_BRIDGE`. Never assume `XAUUSD` has no suffix.
   - Always call `ensureSymbol(brokerSymbol)` and ignore initial `bid === 0 || ask === 0` ticks before accepting data as `LIVE`.
3. **Closed Position History Caveat (`PositionsHistory`):**
   - Because `positionsHistory(from, to)` filters on **open time** (not close time), a trade opened 14 days ago and closed today would be missed by a naive 24-hour window.
   - Strategy: use bounded overlapping lookback (e.g., default 30 days, max 90 days per batch), paginate safely, **deduplicate by `(userId, provider='METARPC', externalTradeId)`** (`positionTicket`), and reconcile partial closes / swaps / commissions / fees via existing `normalizeTradeNetProfit` in `Backend/trading-core/src/analytics.ts` (avoiding double-counting fees!).
4. **Data Source Isolation:**
   - `Candle`, `BrokerServer`, `BrokerAccount`, Redis quote keys (`quote:METARPC:<SYMBOL>`), and `JournalEntry` rows are strictly partitioned by `provider = 'METARPC'`. Switching `MARKET_DATA_PROVIDER` never mixes `MOCK`, `MT5_BRIDGE`, and `METARPC` candles.
5. **Financial Precision:**
   - Convert numeric tickets to `string` immediately at the SDK boundary (prevents JS precision issues on large 64-bit MT5 tickets where possible; flag tickets > `Number.MAX_SAFE_INTEGER` for raw protobuf string inspection if encountered).
   - Format prices/volumes/profits/swaps/commissions via `decimal.js` matching existing repository precision (`4dp` net profit / `R` in journal, broker `digits` for prices).

---

## 6. Proposed Environment Variables

All defaults preserve `MOCK` and prevent accidental billing or live trading:

```env
# MetaRPC NodeMT5 (Phase 6.1 — disabled by default; zero billable terminals unless explicitly enabled)
METARPC_ENABLED=false
METARPC_HOST=mt5.mrpc.pro
METARPC_PORT=443
METARPC_API_KEY=
# Explicit safety gate — prevents spinning up or billing any cloud terminal unintentionally
METARPC_ALLOW_TERMINAL_CREATION=false
# Shared read-only market-data demo feed (server-level; demo + investor password recommended)
METARPC_TERMINAL_ID=
METARPC_TERMINAL_EXPIRATION_MIN=60
METARPC_DELETE_ON_DISCONNECT=false
METARPC_MARKET_LOGIN=
METARPC_MARKET_PASSWORD=
METARPC_MARKET_SERVER=
METARPC_SYMBOL_MAP_JSON={}
METARPC_CALL_TIMEOUT_MS=10000
METARPC_RECONNECT_MAX_MS=30000
METARPC_HISTORY_MAX_LOOKBACK_DAYS=90
METARPC_ALLOW_CONTEST_MODE=false
```

Validation rules (`env.validation.ts`):

- When `MARKET_DATA_PROVIDER=METARPC`, require `METARPC_ENABLED=true`, non-empty `METARPC_API_KEY`, `METARPC_MARKET_LOGIN`, `METARPC_MARKET_PASSWORD`, `METARPC_MARKET_SERVER`, and `METARPC_HOST`.
- Reject `METARPC_TERMINAL_EXPIRATION_MIN=0` (infinite lifetime) in `development` / `staging` unless explicitly overridden.
- Never allow `NODE_ENV=production` to expose raw MetaRPC errors, API keys, or broker passwords in responses/logs.
- Preserve `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `DEMO_SIMULATED_TRADING_ENABLED=false` (in production).

---

## 7. Phased Implementation Plan

### Sub-Phase 6.1A — Dependency Pinning, Legal Check & Schema Foundation

- **Pre-condition:** Owner confirms MetaRPC repo license ambiguity (missing root `LICENSE` vs `package.json` `"license": "MIT"`) and billing terms.
- Add `@metarpc/nodemt5` pinned to verified SHA `fe80dbe9ced1fbec16a1c60d3ecd58ee19fde0b2` (preferring HTTPS tarball URL + SRI integrity hash so `node:22-alpine` builds cleanly without adding `git`, verified against `pnpm install --frozen-lockfile`, `pnpm audit --prod`, and Trivy).
- Add `METARPC = 'METARPC'` to `Backend/shared-types/src/enums.ts`.
- Create additive Prisma migration: `ALTER TYPE "MarketDataProviderType" ADD VALUE IF NOT EXISTS 'METARPC';`.
- Extend `env.validation.ts`, `app-config.service.ts`, `.env.example`, and `audit-redaction` rules (redact `METARPC_API_KEY`, `METARPC_MARKET_PASSWORD`, terminal GUID if sensitive).

### Sub-Phase 6.1B — Thin Read-Only SDK Wrapper (`MetaRpcClientFactory` / `MetaRpcSessionManager`)

- Place under `Backend/api/src/broker/metarpc/`:
  - `metarpc-client.interface.ts`: narrow read-only TypeScript interface (zero trading methods!).
  - `metarpc-client.wrapper.ts`: wraps `MT5Service` with call timeouts, `uuid5` deterministic terminal ID generation, `METARPC_ALLOW_TERMINAL_CREATION` check, `AccountInfo.tradeMode` guard (`DEMO` only by default), `disconnect(deleteOnDisconnect)` lifecycle, error mapping to `AppException`, and secret redaction.
  - `metarpc-time.util.ts`: UTC-safe tick/bar/position timestamp converters with explicit unit tests covering DST / non-zero `utcServerShiftMinutes` / missing `timeUtc`.
  - `metarpc-symbol.mapper.ts`: canonical ↔ broker symbol mapping (`METARPC_SYMBOL_MAP_JSON`) and `SymbolParams` → `SymbolSpecDto` converter (`isMockSpec: false`).
- **Strictly mock-testable** via injected fake `MetaRpcReadOnlyClient` — zero network or billable terminals in unit tests or CI!

### Sub-Phase 6.1C — `MetaRpcMarketDataProvider` (Isolated Streaming & Candles)

- Implement `Backend/api/src/broker/providers/metarpc-market-data.provider.ts` implementing `MarketDataProvider`:
  - `providerType = MarketDataProviderType.METARPC`, `isSimulated = false`, `capabilities.liveTrading = false`.
  - `connect()` enforces `DEMO` mode, syncs `utcServerShiftMinutes`, populates symbol specs (`getSymbolParamsMany()`), calls `ensureSymbol()` per enabled symbol.
  - `getHistoricalCandles()` maps City Trader `Timeframe` (`M1`–`D1`) → `TIMEFRAMES`, calls `priceHistory`, normalizes timestamps, sorts ascending, marks finalized bars cleanly.
  - `subscribeTicks()` opens `streamTicks()`, forwards normalized ticks to `MarketDataService`, handles unexpected stream end / `MrpcError` with exponential backoff, emits `reconnected: true` to trigger `CandlesService.reconcileSymbolSeries()` backfill.
  - Clean `unsubscribe()` and `disconnect(config.metarpcDeleteOnDisconnect)` on module shutdown.
- Wire into `BrokerModule` alongside `MOCK` and `MT5_BRIDGE`.
- Verify `MarketDataService` emits `LIVE` only when connected + market open + fresh ticks; emits `STALE` / `DELAYED` / `DISCONNECTED` / `MARKET_CLOSED` truthfully when upstream stalls or disconnects.

### Sub-Phase 6.1D — Read-Only Account & Position Synchronization

- Implement `Backend/api/src/broker/providers/metarpc-trading-account.provider.ts` implementing `TradingAccountProvider` with **`supportsLiveTrading = false`** and **`isSimulated = false`**:
  - `getAccountSummary()`, `getOpenPositions()`, `getPendingOrders()`, `getTradeHistory()`, `reconcileTicket()` — read-only, enforcing `DEMO` mode on every fresh session.
  - `modifyPositionTpSl()` and `closePosition()` **always throw `403 LIVE_TRADING_BLOCKED`** (never call `MT5Service.modifyOrder` / `closeOrder` / `placeOrder`).
- Per-user credential handling in `AccountsService`:
  - Encrypted in `CredentialVaultService` (AES-256-GCM).
  - Never allow a user to claim a `REAL` / `CENT_LIVE` account or inspect another user's linked account (preserve IDOR `404` checks).
  - Clearly label whether connection uses investor (read-only) password.
- Update `PositionsService` so `METARPC` demo accounts can perform read-only refreshes and expose pending orders while preserving existing `MOCK` demo behavior and zero live execution.
- Note on multi-account cost: **do not** auto-open persistent cloud terminals per user — connect on-demand with bounded TTL (`expiration`) and explicit owner approval flag to avoid runaway per-terminal charges!

### Sub-Phase 6.1E — Trading History Import Evaluation (Journal & Analytics Compatibility)

- Evaluate `getPositionsHistory()` vs `getOrderHistory()` (`DealsHistory`) against a real authorized demo account (during gated POC):
  - Check whether `HistoryPosition` includes accurate `commission`, `swap`, `fee`, `openTimeUtc`, `closeTimeUtc`, `stopLoss`, `takeProfit` for the target broker (e.g., Lirunex Demo or `MetaQuotes-Demo`).
  - Check partial closes, balance deposits/withdrawals (`DEAL_TYPE_BALANCE` must be excluded from trade P/L!), and 64-bit ticket precision.
- Implement opt-in `POST /api/v1/journal/imports/broker-history` **only after** POC confirms parity; map rows into `JournalEntrySource.AUTHORIZED_BROKER_HISTORY` with immutable broker financial fields, `externalTradeId` dedupe, user-scoped ownership, and automatic `journal:mutated` cache invalidation so Phase 6 Analytics (`decimal.js`) recomputes accurately.
- Keep `503 BROKER_HISTORY_NOT_AVAILABLE` for unsupported providers (`MOCK`, `MT5_BRIDGE`, unconfigured `METARPC`).

### Sub-Phase 6.1F — Gated Live Demo POC, Docs & Handover

- Run **only after explicit owner approval & credentials**:
  1. Connect ONE authorized `DEMO` account (investor password preferred, finite `expiration`, single deterministic `uuid5` GUID).
  2. Compare live Bid/Ask, Spread, `SymbolParams`, and finalized OHLC bars (`M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1`) against the same broker/account/symbol/timeframe in MT5.
  3. Verify `STALE` / `DISCONNECTED` transition when stream stops and clean backfill on reconnect.
  4. Verify read-only account summary, open positions, and closed history sample (no orders placed!).
  5. Document observed latencies, broker server name, `utcServerShiftMinutes`, license/pricing confirmations, and parity results in `Backend/docs/METARPC_POC_REPORT.md` (with zero secrets/account numbers!).
  6. Stop/delete the POC terminal cleanly (`disconnect(true)`) if temporary.
- Update `Frontend/openapi.v1.json` (bump minor version, e.g. `v0.6.0` only if new endpoints/enums land), `Frontend/postman_collection.json`, `Frontend/FRONTEND_INTEGRATION.md`, `Backend/docs/API_CONTRACT.md`, and `Backend/docs/BROKER_INTEGRATION.md`.

---

## 8. Verification & Test Matrix

| Layer | Test Scope | Uses Billable Terminal? |
| --- | --- | --- |
| Unit (`metarpc-time.util.spec.ts`) | `timeUtc` vs `utcServerShiftMinutes`, DST shift, ms vs sec conversion, future/stale tick rejection | No |
| Unit (`metarpc-client.wrapper.spec.ts`) | `DEMO`-only rejection of `REAL`/`CONTEST`, `METARPC_ALLOW_TERMINAL_CREATION=false` block, secret redaction, timeout, `uuid5` stability, no trading methods exposed | No |
| Unit (`metarpc-market-data.provider.spec.ts`) | Connect, symbol mapping, historical bar normalization, tick stream forwarding, reconnect + backfill event, clean `unsubscribe()` | No |
| Unit (`metarpc-trading-account.provider.spec.ts`) | Read-only summary/positions/history mapping, `403 LIVE_TRADING_BLOCKED` on mutation methods, `DEAL_TYPE_BALANCE` exclusion, fee normalization | No |
| E2E / Integration (CI PG16 + Redis 7) | Additive `METARPC` enum migration, provider isolation (`MOCK` vs `MT5_BRIDGE` vs `METARPC` candles), IDOR `404`, `VIP_MEMBER` independence, Phase 1–6 regression | No (mock client) |
| Supply-chain / Docker CI | `pnpm install --frozen-lockfile`, `pnpm audit --prod`, Trivy scan, `node:22-alpine` multi-stage Docker build (confirming no `git` needed or explicitly handled) | No |
| Python Bridge CI | Existing `test_bridge.py` (`3/3`) untouched | No |
| Gated Live Demo POC | Real `DEMO` account quote/bar parity, `utcServerShiftMinutes`, investor-password rejection check, history parity, stale/reconnect check | **Yes (1 approved demo terminal only)** |

---

## 9. Open Decisions & External Blockers Requiring Owner Approval

1. **MetaRPC account, API key & billing approval:** Confirm `mrpc.pro` pricing/terms and explicitly approve whether to use a temporary sandbox trial or create 1 billable demo terminal.
2. **SDK license confirmation:** `MetaRPC/NodeMT5` has `license: null` on GitHub (no root `LICENSE` file) despite `"license": "MIT"` in `package.json`. Confirm acceptable legal risk before bundling in production.
3. **Broker demo server & credentials:** Provide (out-of-band, never in chat/Git!) which authorized demo broker server to test first (e.g., Lirunex Demo vs. Exness Demo vs. `MetaQuotes-Demo`) and whether investor (read-only) password is accepted for `ConnectEx`.
4. **Market-data redistribution permission:** Confirm written permission before streaming real broker market data to City Trader WebApp members (vs. internal/POC-only testing).
5. **Broker history model:** Confirm whether closed position history (`PositionsHistory`) matches City Trader's target journal workflows or if raw `DealsHistory` reconstruction is required for partial closes.
6. **Per-user terminal billing policy:** Decide whether Phase 6.1 supports a single server-level demo market-data feed only, or also on-demand per-user read-only demo syncing (costing ~$4/terminal/month if kept running persistently).
7. **Target `CONTEST` accounts:** Confirm whether `tradeMode === 'CONTEST'` stays blocked (default) or allowed alongside `'DEMO'`.

---

## 10. Explicit Phase 6.1 Exclusions

- No live or demo **order placement, modification, cancellation, or closing** through MetaRPC.
- No autonomous Auto Breakeven or signal-to-trade execution.
- No removal or refactoring of `Backend/mt5-bridge/`.
- No modification to `VIP_MEMBER` entitlements, IB deprecation rules, or `main` branch.
- No deployment to production and no change to default `MARKET_DATA_PROVIDER=MOCK`.
