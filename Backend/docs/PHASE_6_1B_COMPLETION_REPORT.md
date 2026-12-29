# City Trader — Phase 6.1B Completion Report

## 1. Executive Summary

Phase 6.1B began with live Gate 0 verification of both real broker connectivity paths:

1. **MetaRPC `NodeMT5` SDK (`@metarpc/nodemt5`):** **`BLOCKED_AWAITING_SDK_LICENSE`** — `https://api.github.com/repos/MetaRPC/NodeMT5` (commit `fe80dbe9ced1fbec16a1c60d3ecd58ee19fde0b2`) still lacks a root `LICENSE` file (`license: null`) despite `package.json` stating `"license": "MIT"`. Per policy, the SDK was **not** installed or vendored.
2. **Local Windows Python MT5 Bridge (`Backend/mt5-bridge/`):** **`BLOCKED_AWAITING_AUTHORIZED_DEMO_ACCOUNT`** — `mt5.initialize(path="C:\\Program Files\\MetaTrader 5 EXNESS\\terminal64.exe")` returned `(-6, 'Terminal: Authorization failed')`, and no Lirunex terminal is installed locally. No real account data or fake prices were generated.

All **dependency-independent** Phase 6.1B hardening, tests, and contract documentation were completed locally without installing unapproved packages, starting billable terminals, or committing/pushing changes.

## 2. Capability Status Matrix

| Capability | Status | Evidence / Blocker |
| --- | --- | --- |
| Official `MetaRPC/NodeMT5` SDK install | `BLOCKED` | `BLOCKED_AWAITING_SDK_LICENSE` (missing root `LICENSE` file) |
| Concrete `metarpc-sdk-readonly.adapter.ts` | `NOT_IMPLEMENTED` | Gated behind SDK license resolution or authorized Option B REST spec |
| Authorized MetaRPC `DEMO` connectivity | `BLOCKED` | No license approval, billing approval, or out-of-band demo credentials |
| Authorized Python MT5 Bridge `DEMO` check | `BLOCKED` | Exness terminal returned `(-6, 'Terminal: Authorization failed')` |
| Read-only `MetaRpcReadOnlyClient` facade | `IMPLEMENTED` | Zero trading / `openDemoAccount` methods exposed |
| `DEMO`-only / `REAL` & `CONTEST` rejection | `TESTED_WITH_MOCK` | `metarpc-integration.spec.ts` |
| Terminal creation gate & UUID v5 reuse | `TESTED_WITH_MOCK` | `METARPC_ALLOW_TERMINAL_CREATION=false` default |
| Distributed Redis lock (fail-closed) | `VERIFIED_WITH_REAL_PROVIDER` | Verified on live Redis 7 in CI run `52491849470` (Phase 6.1A baseline) |
| Bounded reconnect with jitter | `TESTED_WITH_MOCK` | `METARPC_MAX_RECONNECT_ATTEMPTS=10`, `±20%` jitter, `computeReconnectDelayWithJitter` |
| Lock ownership loss safe shutdown | `TESTED_WITH_MOCK` | Fake-timer test confirms disconnect + event emission when `renew()` returns `false` |
| Historical candle OHLC validation & dedupe | `TESTED_WITH_MOCK` | Drops invalid OHLC bounds, deduplicates by UTC open time, skips DST-unsafe bars |
| DST / midnight / weekend timestamp safety | `TESTED_WITH_MOCK` | Refuses blind current-offset subtraction without explicit `timeUtc` |
| Overlapping `OPEN_TIME` history & fee normalization | `TESTED_WITH_MOCK` | Excludes `DEAL_TYPE_BALANCE`, single fee deduction via `normalizeTradeNetProfit` |
| Provider isolation (`MOCK` / `MT5_BRIDGE` / `METARPC`) | `IMPLEMENTED` | `quote:<provider>:<brokerServer>:<symbol>`, `candles:final:<provider>:<brokerServer>:<symbol>:<tf>:<priceBasis>` |
| Real quote & M1–D1 parity test | `BLOCKED` | Awaiting authorized demo connectivity |
| OpenAPI `v0.5.1` & Postman (`19` folders) | `IMPLEMENTED` | Zero breaking changes; illustrative examples clearly labeled |

## 3. Branch, Base Commit & Local Changes

- **Branch:** `feature/phase-6.1b-metarpc-sdk`
- **Base `develop` commit:** `04a93005f8225801e738178150c9283e047191ca` (PR #15 merge commit)
- **Dependency changes:** **None** (`package.json`, `pnpm-lock.yaml`, and `Backend/mt5-bridge/` untouched).
- **Modified / added files (all local, uncommitted):**
  - `Backend/api/src/broker/providers/metarpc-market-data.provider.ts` (jittered bounded reconnect + OHLC bounds validation + UTC candle dedupe)
  - `Backend/api/src/config/env.validation.ts`, `Backend/api/src/config/app-config.service.ts`, `.env.example` (`METARPC_MAX_RECONNECT_ATTEMPTS=10`)
  - `Backend/api/src/broker/metarpc/metarpc-integration.spec.ts` (expanded mock-based tests)
  - `Backend/docs/PHASE_6_1B_IMPLEMENTATION_PLAN.md`, `Backend/docs/PHASE_6_1B_COMPLETION_REPORT.md`, `Backend/docs/METARPC_INTEGRATION_GUIDE.md`, `Backend/docs/METARPC_COMPARISON_REPORT.md`, `Frontend/FRONTEND_INTEGRATION.md`
- **Pre-existing unrelated diff preserved:** `Backend/docs/phases/PHASE_4_COMPLETION_REPORT.md` (CRLF-only; untouched).

## 4. Exact Local Verification Results

| Check | Result | Exact Counts / Notes |
| --- | --- | --- |
| `prisma validate` & `prisma generate` | PASS | Prisma Client v6.19.3 |
| `pnpm build` & `pnpm typecheck` & `pnpm lint` | PASS | 4 packages built; 0 errors, 0 warnings |
| `trading-core` unit tests | PASS | **8/8 suites, 31/31 PASS** (`5.377 s`) |
| `@bui-help/api` unit tests | PASS | **17/17 suites, 61/61 PASS** (`26.359 s`) |
| `@bui-help/api` E2E & integration (memory mode) | PASS | **10/10 suites, 16 passed, 2 skipped** (`34.009 s`) |
| Python MT5 Bridge (`test_bridge.py`) | PASS | **3/3 PASS** (`0.028 s`) |
| **Combined local total** | **PASS** | **111 passed, 0 failed, 2 skipped** (Redis-only CI tests skipped without local Docker) |
| OpenAPI & Postman | PASS | `v0.5.1` (`109` paths / `117` ops); `19` folders |
| Local Docker / live PG16 / live Redis 7 | `BLOCKED` | Docker Desktop unavailable locally; baseline previously verified green on CI `52491849470` / `52494505832` (`04a93005`) |
| Terminal cost incurred | **\$0.00** | Zero terminals created |
| Terminal cleanup required | **None** | Zero terminals active |

## 5. Safety & Stop Conditions Confirmed

- `MARKET_DATA_PROVIDER=MOCK`
- `TRADING_ACCOUNT_PROVIDER=MOCK`
- `METARPC_ENABLED=false`
- `METARPC_ALLOW_TERMINAL_CREATION=false`
- `METARPC_DEMO_ONLY=true`
- `METARPC_READ_ONLY=true`
- `GLOBAL_TRADING_ENABLED=false`
- `LIVE_TRADING_ENABLED=false`
- `tradeExecution=false`
- No commits, pushes, merges, deployments, or PR #7 merges performed.
