# 12 — Phase 1 File Change Log (83 Files)

- **Worktree:** `C:/Users/USER/OneDrive/Desktop/citytrader-phase1-ea-demo`
- **Branch:** `feat/phase-1-xauusd-ea-demo` (base: `8bb2236c0bd53e3c3335de2bb00f2b8b275d4dac`)
- **Original Checkout (`Citytrader-tradingsystem` @ `cd0593e`):** **UNTOUCHED** (`14` pre-existing dirty entries preserved).

## Modified Files (32)

- `.dockerignore`, `.gitignore`
- `.github/workflows/ci.yml` — fresh Phase 1 schema assertions, isolated `8bb2236` upgrade migration test (`buihelp_upgrade_ci`), Jest JSON verification for `phase1-ea-bridge.integration-spec.ts`.
- `Backend/api/src/accounts/{accounts.service,broker-account-repository.interface,memory-broker-account.repository,prisma-broker-account.repository}.ts`
- `Backend/api/src/app.module.ts`, `Backend/api/src/main.ts`
- `Backend/api/src/audit/{audit-redaction.spec,audit-repository.interface}.ts`
- `Backend/api/src/broker/{broker.module,metarpc/metarpc-integration.spec,providers/metarpc-market-data.provider}.ts`
- `Backend/api/src/config/{app-config.service,env.validation}.ts`
- `Backend/api/src/market-data/{market-data.service,market-data.service.spec}.ts`
- `Backend/api/src/permissions/permissions.constants.ts`
- `Backend/api/src/positions/{positions.module,positions.service,positions-exposure.spec}.ts` — exact per-account `XAUUSD` mapping, EA pending orders, canonical exposure spec resolution, `EA_BRIDGE` `dataWarning`.
- `Backend/shared-types/src/{accounts-trading,auth,enums,index}.ts`
- `Frontend/src/components/accounts/positions-exposure-panel.tsx`
- `Frontend/src/components/market/{GoldDashboard,dashboard-view}.tsx`
- `Frontend/src/components/providers/account-provider.tsx` — shared `authorizedBrokerSymbol`.
- `Frontend/src/lib/adapters/account.adapter.ts` — strict exact-match `isAuthorizedGoldSymbol`.
- `database/prisma/schema.prisma`

## Created Files (51)

- `Backend/api/src/broker/interfaces/trading-connector.interface.ts`
- `Backend/api/src/broker/metarpc/metarpc-disconnect-safety.spec.ts`
- `Backend/api/src/broker/trading-connector.registry.ts`
- `Backend/api/src/common/logging/log-redaction.ts`
- `Backend/api/src/ea-bridge/dto/ea-bridge.dto.ts`
- `Backend/api/src/ea-bridge/{ea-auth.guard,ea-bridge-repository.interface,ea-bridge.connector,ea-bridge.controller,ea-bridge.module,ea-bridge.service,ea-bridge.spec,ea-crypto.util,ea-validation.service,memory-ea-bridge.repository,prisma-ea-bridge.repository}.ts` — incl. atomic `claimQueuedCommand`, `QUEUED`-only polling, expired `ack` -> `UNKNOWN`, and removed silent RBAC minting from `EaBridgeConnector`.
- `Backend/api/test/phase1-ea-bridge.integration-spec.ts` — standalone E2E/integration spec verifying live Prisma & Redis drivers when configured in CI.
- `Backend/shared-types/src/ea-bridge.ts` — includes shared `isAuthorizedGoldSymbol()`.
- `Frontend/src/components/ea-demo/ea-demo-trading-section.tsx`
- `Frontend/src/lib/endpoints/ea-demo.ts`
- `MT5/CityTraderConnector/CityTraderConnector.mq5` — account-switch `ExpertRemove()`, `GlobalVariableTemp` single-instance lock.
- `MT5/CityTraderConnector/Include/*.mqh` (13 files — `Reconciliation.mqh` account-scoped fail-closed `seen_<login>_<hash12>.txt`, `CommandPolling.mqh` pre-execution persist/expiry/symbol checks, dynamic `SYMBOL_DIGITS`).
- `MT5/CityTraderConnector/README.md`
- `database/prisma/migrations/20261230180000_phase1_ea_demo_bridge/migration.sql`
- `docs/phase-1/00_*.md` through `14_*.md` (15 files).

*(Excluded by `.gitignore`/`.dockerignore`: local compiled `MT5/CityTraderConnector/CityTraderConnector.ex5`, `compile.log`, `.next/`, `.vercel/`, `__pycache__/`, `.env*`, screenshots.)*
