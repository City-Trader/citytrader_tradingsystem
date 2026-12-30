# 10 — Phase 1 Test Report

- **Worktree:** `C:/Users/USER/OneDrive/Desktop/citytrader-phase1-ea-demo` (`feat/phase-1-xauusd-ea-demo` from `8bb2236c0bd53e3c3335de2bb00f2b8b275d4dac`)
- **Safety Flags:** `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `EA_DEMO_ONLY=true`. Zero real trades executed; zero live broker accounts connected.

## Consolidated Verification Matrix

| Suite / Check | Taxonomy | Status | Exact Result |
| --- | --- | --- | --- |
| Prisma `db:validate` & `db:generate` | Implemented | **PASS** | Schema valid; Client `v6.19.3` generated (`414 ms`), exit `0` |
| Backend `build` (`shared-types`, `trading-core`, `database`, `api`) | Implemented | **PASS** | Exit `0` |
| Backend `lint` (`pnpm.cmd lint`) | Implemented | **PASS** | Exit `0` (re-verified after final `ea-bridge.spec.ts` fix) |
| Backend `typecheck` (`pnpm.cmd typecheck`) | Implemented | **PASS** | Exit `0` |
| Backend `trading-core` unit tests (`pnpm.cmd test`) | Unit tested | **PASS** | `8/8` suites, `35/35` tests (`5.16 s`) |
| Backend `@bui-help/api` unit tests (`pnpm.cmd test`) | Unit tested | **PASS** | `25/25` suites, `112/112` tests (`25.607 s`) — incl. `ea-bridge.spec.ts` recovery/concurrency/RBAC & `positions-exposure.spec.ts` symbol mapping |
| Backend `pnpm.cmd test:e2e` standalone (memory mode) | Integration tested (memory) | **PASS** | `12` passed, `1` skipped (`phase7-infra.integration-spec.ts`), `19` passed, `6` skipped (`54.241 s`); includes `phase1-ea-bridge.integration-spec.ts` (`5.244 s`) |
| MQL5 Compilation (`MetaEditor64.exe`) | Implemented | **PASS** | `CityTraderConnector.mq5` -> `CityTraderConnector.ex5` (`0 errors, 0 warnings, 2181 ms, cpu='X64 Regular'`) |
| Frontend `npm.cmd run lint` / `typecheck` / `build` | Implemented | **PASS** | All exit `0` (`Next.js 16.5.3` Turbopack, `16/16` static routes) |
| Playwright Homepage `/` QA (`17` scenarios + `8` Dark/Light widths `390`, `844`, `1366`, `1780` px) | Simulated terminal tested | **PASS** | `25/25` passed, `0` failed, `0` horizontal overflow, `0` hydration/chart/console/page errors; includes `16_symbol_mapping_xauusdm` & `17_symbol_mapping_explicit_gold` |
| Git Hygiene (`git diff --check`, excluded artifacts) | Implemented | **PASS** | `DIFF_CHECK_RC=0`; `83` reviewed files (`32` modified, `51` untracked); `0` `.ex5`/`.ex4`/`compile.log`/`__pycache__`/`.env`/`.next`/`.vercel`/screenshots; original checkout untouched (`14` entries) |
| Live PG16 / Redis7 Fresh & `8bb2236` Upgrade Migrations | Integration tested (PG/Redis) | **Blocked** | Docker Desktop daemon not running; configured in `.github/workflows/ci.yml` for GitHub CI |
| Actual MT5 Demo Broker Terminal Execution | Actual MT5 Demo tested | **Blocked** / **Not tested** | Requires trader-attached MT5 Demo terminal & WebRequest allowlist (see `11_DEMO_TEST_RESULTS.md`) |

## Tests Requiring GitHub CI

- Phase 1 fresh schema assertions (10 tables, 5 enums, 8 constraints/indexes, safe defaults) in `.github/workflows/ci.yml`.
- Isolated `buihelp_upgrade_ci` migration upgrade from `8bb2236c0bd53e3c3335de2bb00f2b8b275d4dac` with synthetic existing `broker_accounts` + idempotent rerun check.
- `phase1-ea-bridge.integration-spec.ts` asserting `eaRepo instanceof PrismaEaBridgeRepository` and `bus.mode === 'redis'` with `0` skipped assertions via Jest JSON output check.
- `phase7-infra.integration-spec.ts` and Redis-gated tests in `phase6-1-metarpc-lock.integration-spec.ts` / `phase6-workers.integration-spec.ts`.
