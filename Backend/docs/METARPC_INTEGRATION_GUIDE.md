# City Trader — MetaRPC Integration Guide (Phase 6.1)

> **Status:** Option B (`MetaRpcRestReadOnlyAdapter`) implemented locally against the official `https://mt5.mrpc.pro/` REST API Console specification (`84` documented endpoints; zero `@metarpc/nodemt5` SDK installed or copied). Live demo PoC remains gated pending explicit owner approval and out-of-band demo credentials.

## 1. Architecture Overview

Phase 6.1 implements a **server-level shared read-only `METARPC` market data provider** alongside `MOCK` and `MT5_BRIDGE` using Node 22 native `fetch` + `WebSocket` (zero extra npm dependencies, zero trading RPCs):

### Verified Official MetaRPC REST & WebSocket Endpoints Used (Option B)

| Capability | Official Method & Path | Key Safety Details |
| --- | --- | --- |
| Connect | `POST /ConnectEx` | JSON body (no creds in URL), `APIKey` header, sticky **`readOnly: true`** (`TERMINAL_READ_ONLY`), finite `expiration` |
| Health / State | `GET /CheckConnect`, `GET /ConnectState` | `id` header required |
| Disconnect | `GET /Disconnect?delete=true\|false` | `delete=true` only for temporary PoC terminal |
| Account | `GET /AccountSummary` | Conservative `DEMO`-only check; rejects `REAL`, `CONTEST`, `UNKNOWN` |
| Symbols | `GET /SymbolParamsMany`, `/SymbolSelect`, `/SymbolIsSynchronized` | Discovers broker suffixes, contract specs & stops/freeze levels |
| Quote Snapshot | `GET /SymbolInfoTick` | Prefers `timeMscUtc` |
| OHLC History | `GET /QuoteHistory/Bars` | `QH_PERIOD_*` (`M1=1`..`D1=1440`), `fromTimeUtc`/`toTimeUtc`, bounded `nextPageToken` |
| Live Tick Stream | `WS /OnSymbolTick` | `wss://<host>/OnSymbolTick?id=<guid>&apikey=<key>&symbolNames=<list>` (`apikey` scrubbed from errors) |
| Positions & History | `GET /OpenedOrders`, `/PositionsHistory`, `/DealsHistory` | `positionOpenTimeFromUtc` overlapping lookback; `BMT5_DEAL_TYPE_BALANCE` excluded |

Zero references to `/OrderSend`, `/OrderModify`, `/OrderClose`, `/OrderCheck`, `/OrderSendWithoutChecks`, or `/DemoAccount/Open`. Empty `MRPC_API_KEY` is rejected **before** any network call (prevents implicit 6-hour trial terminals).

```text
NestJS MarketDataService / CandlesService
        ↓ (MarketDataProvider contract)
MetaRpcMarketDataProvider (isSimulated = false)
        ├── MetaRpcTerminalLockService (Redis SET NX EX / Lua release+renew)
        ├── assertTerminalCreationAllowed() & deriveDeterministicTerminalGuid()
        ├── assertDemoReadOnlyAccount() (DEMO only; rejects REAL/CONTEST/UNKNOWN)
        ├── metarpc-time.util.ts (explicit UTC preferred; refuses DST-unsafe shifts)
        ├── metarpc-symbol.mapper.ts (suffix map + crossed/zero/stale quote filter)
        └── MetaRpcReadOnlyClient (read-only facade; ZERO trading/signup methods)
                ↓
MetaRpcSdkUnavailableAdapter (default fail-closed until LICENSE approved)
```

Preserved untouched:

- `MARKET_DATA_PROVIDER=MOCK` default
- Windows Python MT5 Bridge (`Backend/mt5-bridge/`)
- Candle aggregation, Key Levels, Indicators, Signal Engine, Risk Calculator
- Trading Journal & Analytics (`normalizeTradeNetProfit`)
- Socket.IO namespaces (`/market`, `/account`, `/signals`, `/notifications`)
- Independent `VIP_MEMBER` role (no IB verification or Lirunex Partner API required)

## 2. Configuration (`Backend/api/src/config/env.validation.ts`)

| Variable | Default | Purpose / Guardrail |
| --- | --- | --- |
| `MARKET_DATA_PROVIDER` | `MOCK` | Committed default remains `MOCK` |
| `METARPC_ENABLED` | `false` | Master enable switch |
| `METARPC_ALLOW_TERMINAL_CREATION` | `false` | Blocks spinning up billable cloud terminals without explicit approval |
| `METARPC_DEMO_ONLY` | `true` | Validation rejects `false` in Phase 6.1 |
| `METARPC_READ_ONLY` | `true` | Validation rejects `false` in Phase 6.1 |
| `MRPC_API_KEY` | `""` | Server-side MetaRPC portal API key (never commit or log) |
| `METARPC_HOST` | `mt5.mrpc.pro` | gRPC gateway host |
| `METARPC_PORT` | `443` | TLS gRPC port |
| `METARPC_TERMINAL_ID` | `""` | Pre-existing authorized terminal GUID (reused across restarts) |
| `METARPC_TERMINAL_EXPIRATION_MIN` | `60` | Finite lifetime in minutes (`0` infinite rejected) |
| `METARPC_DELETE_ON_DISCONNECT` | `false` | Only applies to newly created temporary terminals; never deletes shared configured `METARPC_TERMINAL_ID` |
| `METARPC_SERVER` | `""` | Exact authorized demo broker server name |
| `METARPC_LOGIN` | `""` | Authorized demo login integer |
| `METARPC_INVESTOR_PASSWORD` | `""` | Read-only investor password (preferred over trading password) |
| `METARPC_SYMBOL_MAP_JSON` | `{}` | JSON map `{ "XAUUSD": "<brokerSuffixSymbol>" }` |
| `METARPC_CALL_TIMEOUT_MS` | `10000` | Unary gRPC call deadline |
| `METARPC_RECONNECT_MAX_MS` | `30000` | Max exponential backoff delay (`±20%` jitter applied) |
| `METARPC_MAX_RECONNECT_ATTEMPTS` | `10` | Bounded retry cap before staying `DISCONNECTED` |
| `METARPC_LOCK_TTL_SEC` | `30` | Distributed terminal ownership lock TTL |
| `METARPC_LOCK_RENEW_MS` | `10000` | Lock heartbeat interval |
| `METARPC_HISTORY_MAX_LOOKBACK_DAYS` | `90` | Bounded open-time overlap cap for history sync |

All safety switches remain locked: `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`.

## 3. Data Isolation & Truthful Connection States

- Redis quote cache key: `quote:<provider>:<brokerServer>:<canonicalSymbol>`
- Redis finalized candle cache key: `candles:final:<provider>:<brokerServer>:<symbol>:<timeframe>:<priceBasis>`
- PostgreSQL `candles` table partitioned by `(provider, broker_server_id, symbol_id, timeframe, price_basis)`.
- `MOCK`, `MT5_BRIDGE`, and `METARPC` data never mix and never silently fall back to `MOCK`.
- Provider connection states: `CONNECTING`, `LIVE`, `DELAYED`, `STALE`, `DISCONNECTED`, `UNCONFIGURED`, `MARKET_CLOSED`, `MOCK`.
- `LIVE` is reported **only** after a validated, fresh, non-simulated `DEMO` quote arrives.

## 4. Timestamp & DST Safety Rules

- Ticks (`Quote.time`): must be finite Unix **milliseconds** (Unix seconds mistakenly passed as ms, zero, negative, and future timestamps outside clock skew tolerance are rejected).
- Bars & positions: explicit UTC fields (`timeUtc`, `openTimeUtc`, `closeTimeUtc`, `serverTimeUtc`) are always preferred.
- When explicit UTC fields are absent, `normalizeMetaRpcUtcSec` refuses to apply the broker's current `utcServerShiftMinutes` to historical timestamps that could cross DST boundaries (`source: 'UNSUPPORTED_DST_AMBIGUOUS'`).

## 5. History & Journal Normalization Prep

- MetaRPC `PositionsHistory` filters by position **open time** (not close time).
- `buildOverlappingHistoryWindow` expands the query start backward (bounded by `METARPC_HISTORY_MAX_LOOKBACK_DAYS`) and then filters closed positions strictly to the requested close-time window.
- Stable external trade identifier: `metarpc:<server>:<login>:pos:<ticket>`.
- `DEAL_TYPE_BALANCE` (`type: 2`) rows are excluded from trade P/L.
- Fees (`commission`, `swap`, `otherFees`) are preserved and routed through `normalizeTradeNetProfit` (`@bui-help/trading-core`) so fees are deducted **exactly once**.
- Automatic per-user terminal provisioning and broker history import remain **disabled** until authorized.

## 6. Secret Redaction & Key Management

- `redactMetaRpcSecretText` scrubs `MRPC_API_KEY`, `METARPC_INVESTOR_PASSWORD`, and `METARPC_TERMINAL_ID` from error messages.
- `redactAuditMetadata` redacts `MRPC_API_KEY`, `METARPC_INVESTOR_PASSWORD`, `investorPassword`, `apiKey`, `terminalGuid`, and standard auth/secret keys.
- Future per-user read-only demo credentials must use `CredentialVaultService` (AES-256-GCM).

## 7. Activation Checklist (Requires Owner Approval)

1. Obtain written clarification from MetaRPC regarding the missing root `LICENSE` file in `MetaRPC/NodeMT5`.
2. Pin `@metarpc/nodemt5` to exact audited commit SHA (`fe80dbe9ced1fbec16a1c60d3ecd58ee19fde0b2` or newer audited commit) using an HTTPS tarball + SRI integrity hash compatible with `node:22-alpine` (no `git` required in Docker image), passing `pnpm audit --prod` and Trivy.
3. Confirm billing terms and approve **1 temporary demo terminal** (see [METARPC_COMPARISON_REPORT.md](file:///c:/Users/USER/OneDrive/Desktop/Citytrader-tradingsystem/Backend/docs/METARPC_COMPARISON_REPORT.md)).
4. Supply demo server, login, investor password, and `MRPC_API_KEY` out-of-band (never in Git/chat).
5. Run read-only parity verification and update `METARPC_COMPARISON_REPORT.md` with real observed metrics.
6. Confirm broker market-data redistribution permission before enabling for City Trader WebApp members.
