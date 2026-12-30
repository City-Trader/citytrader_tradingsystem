# City Trader — Phase 6 Implementation Plan

## 1. Verified Baseline

- **Repository:** `City-Trader/citytrader_tradingsystem`
- **Branch:** `feature/phase-6-news-telegram-journal` branched from verified `develop` (`6219d8215fb199d35e1a02ffad4759239b1309e7`, PR #11 merge commit)
- **Pre-implementation CI verification:**
  - Pre-merge PR #11 (`d2d3e40`): GitHub Actions run `52476926347` — 5/5 PASS
  - Post-merge `develop` push (`6219d82`): GitHub Actions run `52478123457` — 5/5 PASS
  - Post-merge PR #7 (`develop` → `main`, `6219d82`): GitHub Actions run `52478130076` — 5/5 PASS (PR #7 remains open; `main` untouched at `f049c56`)
- **Corrected Phase 5 baseline:**
  - `trading-core`: 7/7 suites, 25/25 tests PASS
  - `@bui-help/api` unit: 13/13 suites, 40/40 tests PASS
  - `@bui-help/api` E2E (PostgreSQL 16 + Redis 7): 5/5 suites, 11/11 tests PASS
  - Python MT5 Bridge (`test_bridge.py`): 3/3 tests PASS
  - Combined: **79/79 tests PASS** (76 JS/TS across 25/25 suites + 3 Python)
  - OpenAPI: `v0.4.0` — 68 paths, 71 operations
- **MetaRPC status:** Not present in repository (`0` references). Phase 6 does not depend on MetaRPC or Lirunex Partner API.
- **Safety flags preserved:** `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `MARKET_DATA_PROVIDER=MOCK`, `tradeExecution=false`.

## 2. Repository Structure Preserved

All work stays strictly inside the approved three-folder layout:

- `Frontend/` — Handoff contracts and guides only (`openapi.v1.json`, `postman_collection.json`, `FRONTEND_INTEGRATION.md`). No Next.js source code.
- `Backend/api/` — NestJS 11 modular monolith + standalone BullMQ worker entrypoint (`src/worker.ts`).
- `Backend/trading-core/` — Pure Decimal analytics math (zero NestJS/Prisma/Redis/BullMQ imports).
- `Backend/shared-types/` — Shared enums, DTOs, permissions, audit actions, and WebSocket event contracts.
- `Backend/mt5-bridge/` — Read-only Python MT5 bridge (preserved unchanged).
- `Backend/docs/` — Phase 6 architecture, security, provider, and operational docs.
- `database/prisma/` — Extended schema + single additive, non-destructive migration (`20261229153000_phase6_news_telegram_journal`).

## 3. Additive Database Extensions

Reuses and extends existing models without duplicating tables or resetting migrations:

- **Enums:** extend `EconomicImpact` (`+UNKNOWN`), add `EconomicEventStatus`, `NotificationDeliveryStatus`, `NotificationCategory`, `MembershipStatus`, `TelegramSyncStatus`, `JournalEntrySource`, `JournalTradeDirection`, `JournalEntryStatus`, `JobOutboxStatus`.
- **Extend `EconomicEvent`:** `category`, `revisedPrevious`, `sourceUrl`, `sourceTimezone`, `status`, `version`, `isSimulated`, `rawPayloadJson`, plus indexes on `(status, scheduledAt)` and `(category, scheduledAt)`.
- **Extend `Notification`:** `category`, `deliveryStatus`, `sequence` (BIGSERIAL/BigInt cursor for WS replay), `providerMessageId`, `attemptCount`, `updatedAt`, `metadata` (existing `status` / `readAt` preserved for backward compatibility).
- **Extend `TelegramAccount`:** `syncStatus`, `vipJoinedAt`, `lastSyncAt`, `lastError`.
- **Extend `JournalEntry`:** `source`, `provider`, `externalTradeId`, `direction`, `volume`, `entryPrice`, `exitPrice`, `stopLoss`, `takeProfit`, `openedAt`, `closedAt`, `grossProfit`, `commission`, `swap`, `otherFees`, `netProfit`, `accountCurrency`, `initialRiskAmount`, `plannedRiskReward`, `realizedRMultiple`, `strategyId`, `emotion`, `mistakeCategory`, `setup`, `status`, `isSimulated`, `importJobId`, `rawProviderJson`, plus partial/composite uniqueness on `(userId, provider, externalTradeId)` for duplicate prevention.
- **New durable supporting models:**
  - `NotificationPreference` (user-scoped alert offsets, currencies, minimum impact, timezone, quiet hours, in-app/telegram toggles)
  - `NotificationDelivery` (per-channel attempt history, uncertain timeout tracking, provider message ID)
  - `NewsAlertRule` (configurable event filters and reminder offsets)
  - `TelegramLinkChallenge` (short-lived SHA-256 hashed one-time linking secret, atomic consumption)
  - `TelegramUpdateReceipt` (`updateId` BigInt primary key for webhook replay deduplication)
  - `Membership` (City Trader source-of-truth membership lifecycle, expiration, revocation)
  - `MembershipHistory` (immutable status transition audit history)
  - `MembershipSyncAttempt` (Telegram VIP sync attempt history)
  - `JournalImportJob` & `JournalImportItem` (CSV preview/confirm jobs, row errors, duplicate detection)
  - `AnalyticsSnapshot` (cached versioned overview snapshots invalidated on journal mutations)
  - `BackgroundJobOutbox` (transactional outbox for critical BullMQ dispatches)

## 4. Modules & Dependencies

- **Pinned packages added to `@bui-help/api`:** `bullmq@6.9.4`, `grammy@1.48.1` (compatible with existing `ioredis@5.11.1` and Node.js 22+).
- **`Backend/trading-core/src/analytics.ts`:** Pure Decimal closed-trade analytics engine (win/loss/breakeven rate, profit factor returning `null` when zero losses, monetary & R expectancy, realized-P&L drawdown with balance-adjusted separation, consecutive streaks, cumulative P&L curve, daily/weekly/monthly/symbol/strategy/direction/session breakdowns, USD/USC conversion via `1 USD = 100 USC`, fee normalization, formula-injection-safe CSV cell helper).
- **`Backend/api/src/jobs/`:** BullMQ producer/worker manager with isolated Redis connections (`maxRetriesPerRequest: null`), `upsertJobScheduler` idempotent schedules, memory queue fallback for `CACHE_DRIVER=memory` tests, graceful shutdown, poison-message handling, queue pause/resume, failed-job replay, and admin monitoring API (`/api/v1/admin/jobs/*`).
- **`Backend/api/src/economic-calendar/`:** `MockEconomicCalendarProvider` (default), `ManualImportCalendarProvider`, `TradingEconomicsCalendarProvider` (SSRF-safe trusted base URL, explicit API-key guard, `Importance` 1/2/3/unknown mapping, bounded date range), sync state tracker preserving stale data on provider outage, and REST API (`/api/v1/economic-calendar/*`).
- **`Backend/api/src/news-alerts/`:** Configurable alert engine (default offsets `60, 30, 15, 5, 0` min + confirmed release + revision/reschedule), quiet hours, event-version cancellation/reconciliation, deterministic deduplication keys, zero BUY/SELL signals or trade actions.
- **`Backend/api/src/notifications/`:** Persistent in-app/Telegram notification service, preferences API, delivery attempt tracking, uncertain-outcome handling (no blind duplicate resend), unread count, mark read/read-all, and REST API (`/api/v1/notifications/*`).
- **`Backend/api/src/websocket/notifications.gateway.ts`:** Activates `/notifications` with strict JWT + live DB session + `tokenVersion` check, user-isolated rooms (`user:<id>`), immediate session-revocation disconnect, bounded durable replay cursor, rate limiting, and server events (`notifications:created`, `notifications:updated`, `notifications:unread-count`, `notifications:sync`, `news:upcoming`, `news:released`, `membership:updated`, `system:status`). Preserves `/market`, `/signals`, and `/account` contracts.
- **`Backend/api/src/telegram/`:** `MockTelegramProvider` (default) and `TelegramBotApiProvider` (grammY), webhook secret-token validation, `update_id` replay deduplication, rate limiting, one-time SHA-256 link challenges, `/start`, `/help`, `/link`, `/unlink`, `/status`, `/news`, `/signals`, `/preferences`, `/stop` (strictly NO `/buy`, `/sell`, `/closeall`, `/trade`, `/autotrade`).
- **`Backend/api/src/membership/`:** City Trader authoritative **broker/IB-independent** VIP membership lifecycle (`VIP_MEMBER` role, NOT `IB_VERIFIED_MEMBER`!), entitlement sync, revocation cascade (persist → drop `VIP_MEMBER` role/entitlement → publish `VIP_MEMBERSHIP_REVOKED` on `AUTH_EVENTS_CHANNEL` → disconnect restricted `/signals` WS → enqueue Telegram removal), admin approve/revoke/resync API. Legacy IB verification is **no longer required** for any feature; historical IB records and audit history are preserved read-only/deprecated without auto-promoting legacy `IB_VERIFIED_MEMBER` users to `VIP_MEMBER`.
- **`Backend/api/src/journal/`:** Manual CRUD, account ownership/IDOR checks, CSV import preview/confirm/job status with row/size limits and error report, duplicate detection, formula-injection-safe CSV export, `BROKER_HISTORY_NOT_AVAILABLE` honesty for unconfigured broker history.
- **`Backend/api/src/analytics/`:** REST API wired to `trading-core` analytics engine, Redis caching isolated by `userId + accountId + source + currency + filters`, automatic cache invalidation on journal mutations, and empty-state honesty.
- **`Backend/api/src/worker.ts`:** Standalone BullMQ worker entrypoint (`pnpm worker:dev` / `pnpm worker:start`).

## 5. Verification & Stop Condition

- Run `prisma validate`, `prisma generate`, full monorepo `build`, `typecheck`, `eslint`, unit tests (`trading-core` + `api`), Phase 1–6 E2E suites, Python MT5 bridge tests, OpenAPI `v0.5.0` export, Postman validation, `pnpm audit`, Markdownlint, and secret scan.
- Report Docker/live-PostgreSQL/live-Redis status honestly if Docker daemon is unavailable locally.
- Stop after local implementation, verification, and documentation — do **not** commit, push, merge, deploy, or start Phase 7 without explicit approval.
