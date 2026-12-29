# City Trader — Phase 6.1B Implementation Plan: MetaRPC Client Adapter Selection & Gated Demo PoC

> **Status:** `BLOCKED_AWAITING_SDK_LICENSE` — Live Gate 0 re-check (`2026-12-29`) confirmed `MetaRPC/NodeMT5` (`fe80dbe9ced1fbec16a1c60d3ecd58ee19fde0b2`) still lacks a root `LICENSE` file (`license: null`). Dependency-independent hardening (bounded jittered reconnect, OHLC bounds validation/dedupe, lock-loss disconnect test, and contract examples) is completed locally; **no SDK installed, no billable terminal created, no broker account connected.** Local Python MT5 Bridge fallback check returned `(-6, 'Terminal: Authorization failed')` (`BLOCKED_AWAITING_AUTHORIZED_DEMO_ACCOUNT`).

---

## 1. Baseline & Branch Context

- **Repository:** `City-Trader/citytrader_tradingsystem`
- **Feature branch:** `feature/phase-6.1b-metarpc-sdk`
- **Base `develop` HEAD:** `04a93005f8225801e738178150c9283e047191ca` (PR #15 merge commit — finalized `PHASE_6_1A_COMPLETION_REPORT.md` on top of PR #14 merge commit `60bdf84813bdc71dd64cb969687666f708b03cc9`)
- **Verified Phase 6.1A baseline (PR #14 CI `52491849470` + post-merge `52492684745` & PR #7 `52492696303`):**
  - **110/110** live CI tests PASS (`trading-core` 31, `@bui-help/api` unit 58, live PG16 + Redis 7/BullMQ + distributed lock E2E/integration 18, Python MT5 Bridge 3)
  - **5/5** GitHub Actions checks PASS; Trivy `0` vulnerabilities / `0` misconfigurations
  - OpenAPI **`v0.5.1`** (`109` paths / `117` operations); Postman collection `19` folders
- **PR #15 (docs-only):** [PR #15](https://github.com/City-Trader/citytrader_tradingsystem/pull/15) — CI run `52493774492` **5/5 PASS**, merged at `04a93005f8225801e738178150c9283e047191ca`; post-merge `develop` CI runs `52494505832` (`push`) **5/5 PASS** and `52494512329` (`pull_request` on open PR #7) **5/5 PASS**.
- **`main` branch:** Untouched at `f049c5686484a8a323b7d578cdf9e73d88679e8c`. PR #7 (`develop` → `main`) remains **open**.
- **Pre-existing local diff preserved:** `Backend/docs/phases/PHASE_4_COMPLETION_REPORT.md` (CRLF-only; untouched).

---

## 2. Empirical Licensing & Documentation Findings (`2026-12-29`)

Verified directly against `https://mrpc.pro/terms`, `https://mt5.mrpc.pro/`, and GitHub API (`https://api.github.com/users/MetaRPC/repos`):

1. **MetaRPC Terms of Service (`mrpc.pro/terms`, updated December 19, 2026):**
   - **Section 7 (Intellectual Property):** *"The MetaRPC platform, brand, proprietary APIs, trade copier algorithms, container orchestration, and documentation remain the exclusive intellectual property of MetaRPC."*
   - **Commercial SaaS usage permitted:** *"You may resell the Service: build it into your own products and services, including commercial SaaS platforms, and offer it to your own customers under your own brand and prices, with no additional licensing, white-label or redistribution fees."*
   - **Important distinction:** Section 7 authorizes building on the **MetaRPC Service** itself — it does **not** grant broker market-data redistribution rights from Lirunex, Exness, or any other broker. Broker redistribution permission remains a separate requirement before streaming live prices to City Trader WebApp members.
2. **Sibling GitHub repository license audit:**
   - **Root `MIT` `LICENSE` present:** `CSharpMT5`, `GoMT5`, `JavaMT5`, `PyMT5`, `PyMT4`, `NodeCTrader`, `NodeTradeLocker`, `GoCTrader`, `CSharpCTrader`.
   - **Root `LICENSE` missing (`lic=` blank on GitHub API):** `NodeMT5` (claims `"license": "MIT"` in `package.json`), `NodeMT4`, `CppMT5`, `RubyMT5`, `RustMT5`, and all `*Copier` repos.
   - **Conclusion:** While the inconsistency likely reflects an omitted template file on `NodeMT5`, City Trader must **not** assume MIT redistribution rights for `NodeMT5` until MetaRPC adds the root `LICENSE` file or confirms in writing.
3. **REST API discovery findings (`https://mt5.mrpc.pro/`):**
   - Root URL returns HTTP `200` (`MT5 REST API Console | MetaRPC`) with an interactive **Export Postman Collection** feature.
   - Common OpenAPI auto-discovery URLs (`/swagger/v1/swagger.json` and `/openapi.json`) return HTTP **`404`**.
   - **Trial-terminal warning verbatim on console:** *"No API key. A Connect call from here starts a free trial terminal that stops after 6 hours, not a terminal on your account."* — confirms why our adapter **must always reject empty `MRPC_API_KEY`**.

---

## 3. Option A vs. Option B Integration Comparison

> **Compliance Rule:** Option B is evaluated solely as an authorized client against **officially documented MetaRPC APIs**. It must **never** be used to bypass licensing, Terms of Service, IP ownership (`mrpc.pro/terms` Section 7), or service authorization.

| Criterion | Option A: Official `MetaRPC/NodeMT5` SDK (`@metarpc/nodemt5`) | Option B: Independent Read-Only Client (Documented REST / Raw gRPC) |
| --- | --- | --- |
| **Commercial usage permissions** | Permitted for the MetaRPC **Service** under `mrpc.pro/terms` Sec. 7. Broker market-data redistribution still requires broker authorization. | Same under `mrpc.pro/terms` Sec. 7 — commercial SaaS usage requires an active authorized MetaRPC account and API key. |
| **SDK / protocol licensing** | **`BLOCKED` currently:** `package.json` states `MIT`, root `LICENSE` file absent (unlike `PyMT5`/`GoMT5`/`CSharpMT5`/`JavaMT5`). Needs written clarification or added `LICENSE`. | **REST:** Uses plain HTTP/WS without bundling SDK code (verify MetaRPC permits exported Postman contract use). **Raw gRPC:** Generated `.proto` stubs remain MetaRPC IP unless licensed under an explicit MIT/API grant. |
| **Dependency security** | Adds `@grpc/grpc-js@^1.12.0`, `google-protobuf@^3.21.4`, `ws@^8.23.1` from GitHub (not npm registry). Must pin commit SHA (`fe80dbe9...`) and audit `google-protobuf` 3.x CVEs via `pnpm audit` + Trivy. | **REST:** Zero new runtime dependencies (uses Node 22 native `fetch` + `WebSocket`). **Raw gRPC:** Still requires `@grpc/grpc-js` + `google-protobuf` (or `@protobuf-ts`). |
| **Docker compatibility (`node:22-alpine`)** | Alpine image has no `git`. Installing `github:MetaRPC/NodeMT5` fails unless Dockerfile installs `git` **or** `pnpm` uses a SHA-pinned HTTPS `codeload` tarball with SRI integrity hash. Verify `@grpc/grpc-js` pure-JS runtime on musl. | **REST:** Trivial — zero native addons, zero `git`, zero Dockerfile changes. **Raw gRPC:** Same Alpine dependency considerations as Option A without the GitHub tarball fetch. |
| **API authentication** | `apikey` + terminal `id` sent automatically as gRPC TLS metadata (`mt5.mrpc.pro:443`). Empty key fails cleanly if rejected by our guard. | Explicit `APIKey` / session token headers on every HTTPS/WSS request. Must hard-reject missing `MRPC_API_KEY` to prevent accidental 6-hour trial terminals. |
| **Historical candle support** | Typed `MT5Service.priceHistory(symbol, timeframe, { from?, to?, maxBars? })` → `Bar[]` with optional `timeUtc` field documented in `src/MT5Service.d.ts`. | Documented REST bar endpoints (verify exact schema, pagination, and explicit `timeUtc` field presence from official exported Postman collection). |
| **Real-time streaming support** | First-class gRPC server stream `OnSymbolTick` → `Subscription { unsubscribe() }` with typed `MrpcError` on unexpected stream end. | WebSocket stream (`ConnectStream`) — verify exact framing, ping/pong, symbol subscribe/unsubscribe, and backpressure specs before adopting. |
| **Terminal lifecycle** | `ConnectEx` with `id` (UUID v5), `expiration` (finite minutes), `disconnect(deleteOnDisconnect)` vs. `close()`. | Same backend terminal lifecycle (`/ConnectEx`, `/Disconnect`), verified against official REST docs. |
| **Reconnection behavior** | Clean `onError` callback triggers `MetaRpcMarketDataProvider` exponential backoff + `reconnected: true` candle backfill. | Requires manual WebSocket heartbeat, close-code handling, and reconnect state machine (moderate effort, full control). |
| **Billing controls** | Identical terminal billing (~$4/mo indicative, `0` base minimum). Controlled by our `METARPC_ALLOW_TERMINAL_CREATION=false`, finite TTL, and Redis lock. | Identical backend terminal billing; controlled by the exact same Phase 6.1A guards. |
| **Maintenance overhead** | **Low** — upstream maintains protobuf stubs, DTOs, and error codes (`MrpcError`). Risk: repo is unversioned on npm (`1.0.0`), so pin SHA and upgrade deliberately. | **Higher** — no `/openapi.json` auto-discovery (`404`); breaking REST/WS schema updates require manual tracking against the console Postman export. |

### Recommendation

1. **Primary path — Option A (`@metarpc/nodemt5`)**, **gated on MetaRPC resolving the missing root `LICENSE` file** (adding `LICENSE` to `MetaRPC/NodeMT5` matching `PyMT5`/`GoMT5`/`CSharpMT5`/`JavaMT5`, or sending written confirmation). Its low maintenance overhead, typed `MT5Service` contract, explicit `timeUtc` fields, and `OnSymbolTick` gRPC server stream fit `MetaRpcReadOnlyClient` directly.
2. **Authorized fallback — Option B (documented REST + WebSocket client)**, **only if** MetaRPC declines to clarify `NodeMT5` licensing **and** provides official, versioned REST/WebSocket documentation (e.g., official Postman/OpenAPI spec) with confirmed SaaS usage permission. Zero extra npm deps and zero `node:22-alpine` Dockerfile risk.

---

## 4. Architecture Preservation (Reusing Phase 6.1A Unchanged)

Whichever adapter is selected implements **only** the existing [MetaRpcReadOnlyClient](file:///c:/Users/USER/OneDrive/Desktop/Citytrader-tradingsystem/Backend/api/src/broker/metarpc/metarpc-client.interface.ts) contract and plugs into `METARPC_CLIENT_ADAPTER` in `BrokerModule` when `METARPC_ENABLED=true`:

- **Preserved unchanged:**
  - `MetaRpcMarketDataProvider` & `MetaRpcTradingAccountProvider` (read-only; `403 LIVE_TRADING_BLOCKED` on mutations)
  - `assertDemoReadOnlyAccount` (`DEMO` only; rejects `REAL`, `CONTEST`, `UNKNOWN`, mismatched login/server)
  - `assertTerminalCreationAllowed` + `deriveDeterministicTerminalGuid`
  - `MetaRpcTerminalLockService` (Redis `SET NX EX` + owner-token Lua renew/release; fail-closed on outage)
  - `metarpc-time.util.ts` (explicit UTC preferred; refuses blind DST-unsafe offset subtraction)
  - `metarpc-symbol.mapper.ts` & `metarpc-history.util.ts` (`OPEN_TIME` overlap + dedupe + single fee deduction)
  - Cache/DB isolation (`quote:<provider>:<brokerServer>:<symbol>`, `candles:final:<provider>:<brokerServer>:<symbol>:<timeframe>:<priceBasis>`)
  - `MOCK` provider, Python MT5 Bridge (`Backend/mt5-bridge/`), independent `VIP_MEMBER` role (no IB gate), and all Phase 1–6.1A regression tests (`110/110` CI baseline).

---

## 5. Proposed Phase 6.1B Execution Steps (After Gate Approval)

### Gate 0 — Owner & Legal Clearance (Required Before Coding)

1. Written license confirmation from MetaRPC for **Option A** (`NodeMT5` root `LICENSE`) **or** approval to use **Option B** (official documented REST/WS spec).
2. Explicit confirmation of **1 authorized `DEMO` server**, investor-password availability, out-of-band `MRPC_API_KEY`, and **1-hour PoC billing approval** (`< $0.05` indicative cost).

### Step 1 — Adapter Implementation (`Backend/api/src/broker/metarpc/`)

- **If Option A approved:**
  - Pin `@metarpc/nodemt5` via SHA-pinned HTTPS `codeload` tarball + SRI integrity hash (avoiding `git` requirement in `node:22-alpine`).
  - Run `pnpm install --frozen-lockfile`, `pnpm audit --prod`, Trivy scan, and Docker Alpine build verification.
  - Create `metarpc-nodemt5.adapter.ts` wrapping `MT5Service` (strictly omitting `placeOrder`, `modifyOrder`, `closeOrder`, `checkOrder`, `openDemoAccount`, and `MT5Sugar`).
- **If Option B approved:**
  - Create `metarpc-rest.adapter.ts` implementing `MetaRpcReadOnlyClient` using Node 22 `fetch` + `WebSocket` strictly from official documented endpoints, with `MRPC_API_KEY` mandatory (refusing empty-key trial fallback).
- Wire DI factory in `BrokerModule`: keep `MetaRpcSdkUnavailableAdapter` default whenever `METARPC_ENABLED=false`; select the real adapter only when `METARPC_ENABLED=true`.

### Step 2 — Unit & Contract Tests (Zero Billable Terminals in CI)

- Unit test the new adapter mapping layer (`AccountInfo`, `SymbolParams`, `Quote`, `Bar`, `Position`, `HistoryPosition`, `HistoryDeal`, `Subscription.unsubscribe()`, error redaction, timeout, `MrpcError` / HTTP error translation).
- Confirm all 64-bit MT5 tickets convert cleanly to `string` without precision loss.
- Preserve **110+** CI tests passing with zero real credentials and zero billable terminals in GitHub Actions.

### Step 3 — Gated Live Demo PoC (Owner-Present, Max 60 Minutes)

1. Verify `METARPC_DEMO_ONLY=true`, `METARPC_READ_ONLY=true`, `METARPC_TERMINAL_EXPIRATION_MIN=60`, `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`.
2. Connect **one** authorized `DEMO` account using **investor password**.
3. Confirm `tradeMode === 'DEMO'`, broker server name, `utcServerShiftMinutes`, and explicit `timeUtc` availability on `Bar` / `HistoryPosition`.
4. Compare XAUUSD Bid/Ask/Spread, `SymbolParams`, and finalized `M1`–`D1` OHLC candles against the same MT5 terminal/server/symbol.
5. Test stale/disconnect transition (`LIVE` → `DELAYED` / `STALE` / `DISCONNECTED`) and reconnect backfill without `MOCK` contamination.
6. Verify read-only `getAccountSummary()`, `getOpenedOrders()`, and closed history (`OPEN_TIME` filter + fee accuracy vs. `DealsHistory`).
7. Tear down cleanly (`disconnect(true)` only for temporary PoC terminal), confirm `0` active billable terminals in `mrpc.pro` portal, and publish real observed metrics in `Backend/docs/METARPC_COMPARISON_REPORT.md` (zero secrets/account numbers).

### Step 4 — Security, Docs & PR Finalization

- Update `METARPC_INTEGRATION_GUIDE.md`, `METARPC_COMPARISON_REPORT.md`, `API_CONTRACT.md`, `WEBSOCKET_PROTOCOL.md`, `FRONTEND_INTEGRATION.md`, and `PHASE_6_1B_COMPLETION_REPORT.md`.
- Keep `MARKET_DATA_PROVIDER=MOCK` committed default until broker market-data redistribution permission is confirmed in writing.

---

## 6. Required Safety Configuration & Stop Conditions

```env
MARKET_DATA_PROVIDER=MOCK
TRADING_ACCOUNT_PROVIDER=MOCK
METARPC_ENABLED=false
METARPC_ALLOW_TERMINAL_CREATION=false
METARPC_DEMO_ONLY=true
METARPC_READ_ONLY=true
GLOBAL_TRADING_ENABLED=false
LIVE_TRADING_ENABLED=false
```

`tradeExecution=false` remains strictly enforced.

**Stop Conditions (All Active):**

- Do not install `@metarpc/nodemt5` until licensing is clarified.
- Do not create a billable terminal or run an uncontrolled 6-hour trial fallback.
- Do not connect any `REAL`, `CONTEST`, or `UNKNOWN` account.
- Do not redistribute live broker market data to members without written broker permission.
- Do not start real broker testing until authorized demo credentials and explicit PoC approval are supplied.
