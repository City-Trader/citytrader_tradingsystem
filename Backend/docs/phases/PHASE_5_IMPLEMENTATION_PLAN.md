# Phase 5 Implementation Plan — MT5 Account Management & Bulk Trade Manager

**Project:** City Trader Trading WebApp (Backend)
**Branch:** `feature/phase-5-mt5-trade-manager` (created from verified `develop` @ `334a114`)
**Date:** 2026-12-29

## 1. Pre-Implementation Audit & Baseline

- Post-merge `develop` CI runs for `334a114053af51c89625cb901b8a9c99416bd2fb` passed (`52460288329` push & `52460297989` pull_request).
- Existing reusable schema models in `database/prisma/schema.prisma`:
  - `BrokerServer`, `BrokerAccount`, `PositionSnapshot`, `TradeAction`, `TradeActionItem`, `AuditLog`
- Existing reusable code:
  - `TradingAccountProvider` interface (`Backend/api/src/broker/interfaces/trading-account-provider.interface.ts`)
  - `calculateWeightedAverageEntry()` (`Backend/trading-core/src/risk-calculator.ts`)
  - `WsAuthService`, `JwtAuthGuard`, `EmailVerifiedGuard`, `PermissionsGuard`, `AuditService`, `CACHE_EVENT_BUS`
  - Inactive stub `AccountGateway` in `Backend/api/src/websocket/private-namespaces.gateway.ts`
- Safety constraints preserved:
  - `GLOBAL_TRADING_ENABLED=false`
  - `LIVE_TRADING_ENABLED=false`
  - `entitlements.tradeExecution=false`
  - `featureAvailability.mt5Trading=false` (live trading remains disabled)
  - Official Lirunex API access remains unconfirmed — no invented endpoints or undocumented auth flows.

## 2. Parallel Connectivity Research Summary

1. **Official Lirunex Connectivity:**
   - Lirunex provides partner/IB portals (LX Royal IB Programme) and institutional FIX API access on an individual onboarding basis. Public developer documentation for REST/MT5 Manager/IB Partner APIs is not publicly published; direct tickets to Lirunex support/account management are required for API specifications and credentials.
2. **MetaApi Cloud (`metaapi.cloud-sdk`):**
   - Native TypeScript/Node.js SDK fitting directly inside NestJS on Linux VPS / Railway / Render (no Windows VPS required).
   - Provides `getAccountInformation`, `getPositions`, `modifyPosition`, `closePosition`, and streaming/RPC connections (requires `waitSynchronized()`).
   - Enforces CPU-credit bucket limits (`429` with retry metadata) and streaming credit pools per account; paid cloud subscription model. Requires verifying Lirunex server support, cost, and redistribution terms.
   - Error handling surfaces `NotSynchronizedError`, `TradeError` (`numericCode`/`stringCode` MT5 retcodes), `TooManyRequestsError`, and `ValidationError`/`NotFoundError`.
3. **Optional MT5 Python Bridge (`MetaTrader5` package):**
   - Windows-only IPC bridge requiring a running MT5 desktop terminal on a Windows VPS (`initialize()`, `account_info()`, `positions_get()`, `copy_ticks_from()`, `order_send()`, `order_check()`).
   - Supports `TRADE_ACTION_DEAL` and `TRADE_ACTION_SLTP`; requires validating `trade_stops_level`, `trade_freeze_level`, and `digits` rounding to avoid `retcode 10016` (`TRADE_RETCODE_INVALID_STOPS`) and `10013` (`TRADE_RETCODE_INVALID_REQUEST`).
   - Requires written broker redistribution permission for shared market data and careful per-account terminal isolation for multi-user trading.

## 3. Target Phase 5 Deliverables

1. **Database (additive, non-destructive migration):**
   - `20261229140000_phase5_mt5_trade_manager/migration.sql`
   - Additive columns on `broker_accounts` (`account_label`, `is_simulated`, `sync_version`, `demo_simulated_trading`), `position_snapshots` (`closed_at`, `close_price`, `exit_reason` + composite index), and `trade_actions` (`is_simulated`, `version`, `snapshot_quote_time_msc`, `error_code`, `error_message`).
2. **Shared Types (`@bui-help/shared-types`):**
   - `accounts-trading.ts` DTOs & contracts, Phase 5 enums, error codes, permissions, audit action types, and `/account` WebSocket event contracts.
3. **Broker Account Providers & Credential Vault (`Backend/api/src/broker/`):**
   - `CredentialVaultService` (AES-256-GCM authenticated encryption, versioned envelope, never logs or leaks secrets).
   - Extended `TradingAccountProvider` interface (`getPendingOrders`, `getTradeHistory`, `getHealth`, `isSimulated`, `providerType`).
   - `MockTradingAccountProvider` (clearly simulated, USD & USC cent demo accounts, live mock quotes for P&L, deterministic ambiguous-outcome hook for reconciliation tests).
   - `LirunexTradingAccountProvider`, `MetaApiTradingAccountProvider`, `MT5BridgeTradingAccountProvider` unconfigured boundaries (`PROVIDER_NOT_CONFIGURED`).
4. **NestJS Modules (`Backend/api/src/`):**
   - `accounts/` — Connect, list, get, disconnect (soft-delete), sync, provider status.
   - `positions/` — Open positions, pending orders, weighted average entry prices, closed history.
   - `trading/` — Safety gate matrix, constraint validator (`stopsLevel`, `freezeLevel`, `digits`, lot grid, stale data), preview/confirm/cancel/reconcile workflow, idempotency, optimistic locking, per-ticket results, reconciliation without blind retries.
   - `websocket/account.gateway.ts` — Active authenticated `/account` namespace with strict per-account ownership verification, Redis/memory event bus broadcast, and session/deletion disconnect.
5. **Security & Verification:**
   - Unit tests for `CredentialVaultService`, `TradeValidationService`, and `TradeSafetyService`.
   - Comprehensive E2E suite `phase5-accounts-trading.e2e-spec.ts` covering tenant isolation / IDOR (REST + WS), bulk TP/SL actions, idempotency, concurrent confirms, expired previews, ambiguous outcome reconciliation, live account blocking, and unconfigured providers.
   - OpenAPI `v0.4.0` export, Postman collection update, and frontend integration handoff documentation.

## 4. Non-Goals / Deferred

- No actual broker trade execution.
- No invented Lirunex endpoints or unauthorized credentials.
- No production deployment, merge, or Phase 6 work (Economic Calendar / Telegram / Journal).
