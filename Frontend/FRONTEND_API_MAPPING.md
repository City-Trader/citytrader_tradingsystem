# City Trader — Frontend API Mapping (`OpenAPI v0.5.3`)

Source of truth: `Frontend/openapi.v1.json` (**114 paths / 125 operations**) and `Backend/api/src/**/*.controller.ts`. Base URL: `NEXT_PUBLIC_API_URL` (`http://localhost:4000/api/v1`).

## 1. Standard Response Envelope & Pagination

- **Success envelope** (all JSON routes except `/journal/export` and `/metrics`):
  `{ "success": true, "data": <T>, "meta"?: { "page", "limit", "total", "totalPages" }, "requestId": "<uuid>" }`
- **Error envelope:**
  `{ "success": false, "error": { "code": "<ErrorCode>", "message": "...", "details"?: unknown }, "requestId": "<uuid>" }`
- **Decimal & timestamp formats:** Monetary/lot/price-spec values serialize as **Decimal strings** (e.g. `"51.8000"`, `"0.0500"`). Timestamps are ISO 8601 UTC strings; OHLC `candle.time` is Unix UTC **seconds**.
- **Auth:** `Authorization: Bearer <accessToken>` (in-memory only). Refresh cookie `buihelp_refresh_token` is `HttpOnly` and requires `credentials: 'include'`.

## 2. Authentication, Users & Deprecated Legacy IB

| Method | Path | Auth / Role | Prisma Models | Consuming Frontend File |
| --- | --- | --- | --- | --- |
| `POST` | `/auth/register` | Public | `User`, `UserRole`, `EmailVerificationChallenge` | `src/app/register/page.tsx` |
| `POST` | `/auth/email/verify` | Public | `EmailVerificationChallenge`, `User` | `src/app/verify-email/page.tsx` |
| `POST` | `/auth/email/resend` | Public (cooldown) | `EmailVerificationChallenge` | `src/app/verify-email/page.tsx` |
| `POST` | `/auth/login` | Public | `User`, `RefreshSession` | `src/app/login/page.tsx`, `auth-provider.tsx` |
| `POST` | `/auth/refresh` | Refresh Cookie (`CSRF_ORIGIN_REJECTED`) | `RefreshSession` | `src/lib/api.ts` |
| `POST` | `/auth/logout` | Bearer | `RefreshSession` | `src/components/auth-provider.tsx` |
| `POST` | `/auth/logout-all` | Bearer | `RefreshSession` | `src/app/profile/page.tsx` |
| `GET` | `/auth/me` | Bearer | `User`, `UserRole`, `Membership` | `src/components/auth-provider.tsx` |
| `POST` | `/auth/forgot-password` | Public (generic ok) | `PasswordResetChallenge` | `src/app/forgot-password/page.tsx` |
| `POST` | `/auth/reset-password` | Public | `PasswordResetChallenge`, `RefreshSession` | `src/app/reset-password/page.tsx` |
| `POST` | `/auth/change-password` | Bearer | `User`, `RefreshSession` | `src/app/profile/page.tsx` |
| `GET` | `/users/me` | Bearer | `User`, `UserRole` | `src/app/profile/page.tsx` |
| `PATCH` | `/users/me` | Bearer (safe fields only) | `User` | `src/app/profile/page.tsx` |
| `GET` | `/users/me/sessions` | Bearer | `RefreshSession` | `src/app/profile/page.tsx` |
| `DELETE` | `/users/me/sessions/{id}` | Bearer (own) | `RefreshSession` | `src/app/profile/page.tsx` |
| `POST` | `/ib/verify` | Bearer (**DEPRECATED**) | `IBVerification` | *Do not build (audit only)* |
| `GET` | `/ib/status` | Bearer (**DEPRECATED**) | `IBVerification` | *Do not build (audit only)* |
| `GET` | `/ib/history` | Bearer (**DEPRECATED**) | `IBVerification`, `IBVerificationReview` | *Do not build (audit only)* |

Key error codes: `INVALID_CREDENTIALS`, `EMAIL_ALREADY_REGISTERED`, `EMAIL_VERIFICATION_REQUIRED`, `VERIFICATION_TOKEN_INVALID`, `VERIFICATION_TOKEN_EXPIRED`, `VERIFICATION_COOLDOWN_ACTIVE`, `VERIFICATION_ATTEMPTS_EXCEEDED`, `ACCOUNT_DISABLED`, `SESSION_REVOKED`, `CSRF_ORIGIN_REJECTED`, `RATE_LIMITED`.

## 3. Market Data, Key Levels, Indicators, Signals & Risk

*(Note: Public market endpoints allow anonymous access ONLY when backend sets `MARKET_WS_PUBLIC_MOCK=true` in non-production; otherwise Bearer JWT is required.)*

| Method | Path | Auth / Role | Params / Body Highlights | Prisma Models | Consuming Frontend File |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/symbols` | Policy-gated | `?enabled=true&category=` | `Symbol` | `src/components/market/symbol-select.tsx` |
| `GET` | `/symbols/{symbol}` | Policy-gated | Path `symbol` (e.g. `XAUUSD`) | `Symbol` | `src/components/market/market-chart.tsx` |
| `GET` | `/candles` | Policy-gated | `?symbol=XAUUSD&tf=M5&limit=300` | `Candle` (or live memory/provider) | `src/components/market/market-chart.tsx` |
| `GET` | `/quotes` | Policy-gated | `?symbol=XAUUSD` | Redis / live cache | `src/components/market/quote-ticker.tsx` |
| `GET` | `/market/status` | Policy-gated | Provider, `brokerServer`, `connectionState`, `isSimulated`, `quoteAgeMs` | In-memory / Redis | `src/components/market/feed-status-badge.tsx` |
| `GET` | `/key-levels` | Bearer (`key-levels:read`) | `?symbol=&timeframe=M5` | `Candle`, Redis cache | `src/components/market/market-chart.tsx` |
| `GET` | `/key-levels/{symbol}` | Bearer (`key-levels:read`) | `?timeframe=M5&minPreviousBars=` | `Candle`, Redis cache | `src/components/market/market-chart.tsx` |
| `GET` | `/indicators` | Bearer (`key-levels:read`) | `?symbol=&timeframe=M5` | `Candle` | `src/components/market/indicators-panel.tsx` |
| `GET` | `/indicators/{symbol}` | Bearer (`key-levels:read`) | `?timeframe=M5` | `Candle` | `src/components/market/indicators-panel.tsx` |
| `GET` | `/signals` | Bearer + verified email + **`VIP_MEMBER`** / `ADMIN` | `?page=&limit=&symbol=&status=&timeframe=` | `Signal`, `SignalStrategyVersion` | `src/app/signals/page.tsx` |
| `GET` | `/signals/active` | Bearer + **`VIP_MEMBER`** / `ADMIN` | `?symbol=` | `Signal` | `src/app/signals/page.tsx` |
| `GET` | `/signals/history` | Bearer + **`VIP_MEMBER`** / `ADMIN` | `?page=&limit=&symbol=` | `Signal` | `src/app/signals/page.tsx` |
| `GET` | `/signals/{id}` | Bearer + **`VIP_MEMBER`** / `ADMIN` | Path UUID | `Signal` | `src/app/signals/[id]/page.tsx` |
| `GET` | `/signals/{id}/events` | Bearer + **`VIP_MEMBER`** / `ADMIN` | Path UUID | `SignalLifecycleEvent` | `src/app/signals/[id]/page.tsx` |
| `POST` | `/risk/estimate` | Bearer (`risk:estimate`) | `{ symbol, direction, mode, entryPrice, stopLossPrice, tp1Price?, tp2Price?, accountEquity, accountCurrency, accountCurrencyConfirmed, riskPercentage?, fixedRiskAmount?, lotSize?, includeSpreadCost, includeCommission, conversionRateToAccount? }` | `Symbol` | `src/app/risk/page.tsx` |
| `POST` | `/risk/average-entry` | Bearer (`risk:estimate`) | `{ symbol, positions[] }` | `Symbol` | `src/app/risk/page.tsx` |
| `GET` | `/risk/symbol-specs/{symbol}` | Bearer (`risk:estimate`) | Returns `specFreshness` (`MOCK`/`FRESH`/`STALE`) | `Symbol` | `src/app/risk/page.tsx` |

Key error codes: `INVALID_SYMBOL`, `INVALID_TIMEFRAME`, `FEED_STALE`, `FEED_DISCONNECTED`, `MARKET_CLOSED`, `INSUFFICIENT_DATA`, `VIP_MEMBERSHIP_REQUIRED`, `SIGNAL_NOT_FOUND`, `RISK_INVALID_INPUT`, `RISK_CONVERSION_REQUIRED`, `RISK_SPEC_UNAVAILABLE` (`503` when `STALE`!).

## 4. Broker Accounts, Positions, Bulk Trade Simulator & Safety

| Method | Path | Auth / Role | Key Notes | Prisma Models | Consuming Frontend File |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/trading/safety-status` | Bearer | Global/live switches, emergency stop, provider readiness | `SystemSetting` | `src/components/layout/safety-banner.tsx` |
| `GET` | `/accounts/providers/status` | Bearer | `MOCK` / `METARPC` / unconfigured capability matrix | — | `src/app/accounts/page.tsx` |
| `POST` | `/accounts/connect` | Bearer + **verified email** (`accounts:manage:own`) | Rejects `LIVE` (`403 LIVE_TRADING_BLOCKED`) & mismatched `METARPC` login (`403 FORBIDDEN`, 0 orphan rows) | `BrokerAccount`, `BrokerServer` | `src/app/accounts/page.tsx` |
| `GET` | `/accounts` | Bearer (`accounts:read:own`) | Owned accounts only | `BrokerAccount` | `src/app/accounts/page.tsx` |
| `GET` | `/accounts/{id}` | Bearer (own, `404` IDOR) | Includes `lastMarginLevel`, `lastPendingOrderCount` | `BrokerAccount` | `src/app/accounts/[id]/page.tsx` |
| `POST` | `/accounts/{id}/sync` | Bearer (own, `404` IDOR) | Refreshes equity, margin, open/pending, history | `BrokerAccount`, `PositionSnapshot` | `src/app/accounts/[id]/page.tsx` |
| `DELETE` | `/accounts/{id}` | Bearer (own, `accounts:manage:own`) | Soft-delete + purges encrypted credentials | `BrokerAccount` | `src/app/accounts/[id]/page.tsx` |
| `GET` | `/accounts/{id}/positions` | Bearer (own) | `?refresh=true&symbol=&side=`; truthful `dataWarning` | `PositionSnapshot` | `src/app/accounts/[id]/page.tsx` |
| `GET` | `/accounts/{id}/exposure` | Bearer (own) | `?refresh=true`; net/hedged volume, notional, `bySymbol` | `PositionSnapshot`, `BrokerAccount` | `src/app/accounts/[id]/page.tsx` |
| `GET` | `/accounts/{id}/history` | Bearer (own) | `?page=1&limit=20` | `PositionSnapshot` | `src/app/accounts/[id]/page.tsx` |
| `POST` | `/accounts/{id}/breakeven-policy/evaluate` | Bearer (own) | Read-only evaluator (`autonomousExecutionEnabled: false`) | `PositionSnapshot` | `src/app/accounts/[id]/trade-manager/page.tsx` |
| `POST` | `/accounts/{id}/bulk-actions/preview` | Bearer (own) | `MOCK` only (`403 LIVE_TRADING_BLOCKED` on `METARPC`) | `TradeAction`, `TradeActionItem` | `src/app/accounts/[id]/trade-manager/page.tsx` |
| `POST` | `/accounts/{id}/bulk-actions/confirm` | Bearer (own) | `{ previewId, idempotencyKey, confirm: true }` | `TradeAction`, `TradeActionItem` | `src/app/accounts/[id]/trade-manager/page.tsx` |
| `POST` | `/accounts/{id}/bulk-actions/{actionId}/cancel` | Bearer (own) | Cancels unused preview | `TradeAction` | `src/app/accounts/[id]/trade-manager/page.tsx` |
| `POST` | `/accounts/{id}/bulk-actions/{actionId}/reconcile` | Bearer (own) | Resolves `NEEDS_RECONCILIATION` | `TradeAction` | `src/app/accounts/[id]/trade-manager/page.tsx` |
| `GET` | `/accounts/{id}/bulk-actions` | Bearer (own) | Paginated | `TradeAction` | `src/app/accounts/[id]/trade-manager/page.tsx` |
| `GET` | `/accounts/{id}/bulk-actions/{actionId}` | Bearer (own) | Per-ticket outcomes | `TradeAction`, `TradeActionItem` | `src/app/accounts/[id]/trade-manager/page.tsx` |

Key error codes: `ACCOUNT_NOT_FOUND` (`404`), `ACCOUNT_ALREADY_LINKED` (`409`), `PROVIDER_NOT_CONFIGURED` (`503`), `LIVE_TRADING_BLOCKED` (`403`), `TRADING_DISABLED`, `INVALID_PREVIEW`, `PREVIEW_EXPIRED`, `PREVIEW_ALREADY_USED`, `STALE_ACCOUNT_DATA`, `INVALID_STOPS_LEVEL`, `FREEZE_LEVEL_VIOLATION`, `AMBIGUOUS_OUTCOME`, `NO_ELIGIBLE_POSITIONS`.

## 5. Economic Calendar, Notifications, Telegram & VIP Membership

| Method | Path | Auth / Role | Prisma Models | Consuming Frontend File |
| --- | --- | --- | --- | --- |
| `GET` | `/economic-calendar/events` | Bearer (`calendar:read`) | `EconomicEvent` | `src/app/calendar/page.tsx` |
| `GET` | `/economic-calendar/upcoming` | Bearer (`calendar:read`) | `EconomicEvent` | `src/app/calendar/page.tsx` |
| `GET` | `/economic-calendar/status` | Bearer (`calendar:read`) | `EconomicEvent` | `src/app/calendar/page.tsx` |
| `GET` | `/economic-calendar/events/{id}` | Bearer (`calendar:read`) | `EconomicEvent` | `src/app/calendar/page.tsx` |
| `POST` | `/economic-calendar/events/manual` | `ADMIN` / `SUPER_ADMIN` (`calendar:admin`) | `EconomicEvent` | `src/app/admin/calendar/page.tsx` |
| `POST` | `/economic-calendar/sync` | `ADMIN` / `SUPER_ADMIN` (`calendar:admin`) | `EconomicEvent`, `BackgroundJobOutbox` | `src/app/admin/calendar/page.tsx` |
| `GET` | `/notifications` | Bearer (`notifications:read`) | `Notification` | `src/components/notifications/drawer.tsx` |
| `GET` | `/notifications/unread-count` | Bearer | `Notification` | `src/components/notifications/bell.tsx` |
| `GET` | `/notifications/preferences` | Bearer (`notifications:manage-own`) | `NotificationPreference` | `src/app/settings/notifications/page.tsx` |
| `PATCH` | `/notifications/preferences` | Bearer (`notifications:manage-own`) | `NotificationPreference` | `src/app/settings/notifications/page.tsx` |
| `PATCH` | `/notifications/read-all` | Bearer | `Notification` | `src/components/notifications/drawer.tsx` |
| `PATCH` | `/notifications/{id}/read` | Bearer (own) | `Notification` | `src/components/notifications/drawer.tsx` |
| `GET` | `/news-alerts/rules` | Bearer (`notifications:read`) | `NewsAlertRule` | `src/app/settings/notifications/page.tsx` |
| `POST` | `/news-alerts/rules` | Bearer (`notifications:manage-own`) | `NewsAlertRule` | `src/app/settings/notifications/page.tsx` |
| `GET` | `/news-alerts/rules/{id}` | Bearer (own, `404` IDOR) | `NewsAlertRule` | `src/app/settings/notifications/page.tsx` |
| `PATCH` | `/news-alerts/rules/{id}` | Bearer (own, `404` IDOR) | `NewsAlertRule` | `src/app/settings/notifications/page.tsx` |
| `DELETE` | `/news-alerts/rules/{id}` | Bearer (own, `404` IDOR) | `NewsAlertRule` | `src/app/settings/notifications/page.tsx` |
| `POST` | `/telegram/link` | Bearer (`telegram:link`) | `TelegramLinkChallenge`, `TelegramAccount` | `src/app/settings/telegram/page.tsx` |
| `DELETE` | `/telegram/link` | Bearer (`telegram:link`) | `TelegramAccount`, `TelegramLinkChallenge` | `src/app/settings/telegram/page.tsx` |
| `GET` | `/telegram/status` | Bearer (`telegram:link`) | `TelegramAccount` | `src/app/settings/telegram/page.tsx` |
| `POST` | `/telegram/webhook` | Public (Bot secret header) | `TelegramUpdateReceipt` | *Backend-only (Telegram servers)* |
| `GET` | `/membership/me` | Bearer (`membership:read-own`) | `Membership`, `MembershipHistory` | `src/app/membership/page.tsx` |
| `GET` | `/membership/status` | Bearer (`membership:read-own`) | `Membership`, `TelegramAccount` | `src/app/membership/page.tsx` |

## 6. Trading Journal & Analytics

| Method | Path | Auth / Role | Key Notes | Prisma Models | Consuming Frontend File |
| --- | --- | --- | --- | --- | --- |
| `POST` | `/journal/entries` | Bearer (`journal:write-own`) | Manual entry | `JournalEntry` | `src/app/journal/page.tsx` |
| `GET` | `/journal/entries` | Bearer (`journal:read-own`) | Filters + `?page=&limit=` (**NOT** `/journal`!) | `JournalEntry` | `src/app/journal/page.tsx` |
| `GET` | `/journal/entries/{id}` | Bearer (own) | Single entry | `JournalEntry` | `src/app/journal/[id]/page.tsx` |
| `PATCH` | `/journal/entries/{id}` | Bearer (own) | Annotations only; imported financials immutable | `JournalEntry` | `src/app/journal/[id]/page.tsx` |
| `DELETE` | `/journal/entries/{id}` | Bearer (own) | Archives entry | `JournalEntry` | `src/app/journal/[id]/page.tsx` |
| `POST` | `/journal/import/preview` | Bearer (`journal:write-own`) | CSV preview + duplicate detection | `JournalImportJob`, `JournalImportItem` | `src/app/journal/import/page.tsx` |
| `POST` | `/journal/import/confirm` | Bearer (`journal:write-own`) | Idempotent confirm | `JournalImportJob`, `JournalEntry` | `src/app/journal/import/page.tsx` |
| `GET` | `/journal/import/jobs/{id}` | Bearer (own) | Job status & row errors | `JournalImportJob`, `JournalImportItem` | `src/app/journal/import/page.tsx` |
| `POST` | `/journal/import/broker-history` | Bearer (`journal:write-own`) | Body `{ brokerAccountId?, fromUtc?, toUtc? }`; `503` on `MOCK` | `JournalEntry` | `src/app/journal/import/page.tsx` |
| `GET` | `/journal/export` | Bearer (`journal:read-own`) | **Raw `text/csv` (NOT JSON envelope!)** | `JournalEntry` | `src/app/journal/page.tsx` |
| `GET` | `/analytics/overview` | Bearer (`analytics:read-own`) | `?accountId=&from=&to=&symbol=&strategyId=&direction=&currency=&source=&startingBalance=` | `JournalEntry`, `AnalyticsSnapshot` | `src/app/analytics/page.tsx` |
| `GET` | `/analytics/pnl-curve` | Bearer | Cumulative realized P&L curve points | `JournalEntry` | `src/app/analytics/page.tsx` |
| `GET` | `/analytics/drawdown` | Bearer | `trueEquityDrawdown` is always `null` | `JournalEntry` | `src/app/analytics/page.tsx` |
| `GET` | `/analytics/daily` | Bearer | UTC daily breakdown | `JournalEntry` | `src/app/analytics/page.tsx` |
| `GET` | `/analytics/weekly` | Bearer | ISO UTC weekly breakdown | `JournalEntry` | `src/app/analytics/page.tsx` |
| `GET` | `/analytics/monthly` | Bearer | UTC monthly breakdown | `JournalEntry` | `src/app/analytics/page.tsx` |
| `GET` | `/analytics/symbols` | Bearer | Per-symbol breakdown | `JournalEntry` | `src/app/analytics/page.tsx` |
| `GET` | `/analytics/strategies` | Bearer | Per-strategy breakdown | `JournalEntry` | `src/app/analytics/page.tsx` |
| `GET` | `/analytics/sessions` | Bearer | `ASIA` / `LONDON` / `NEW_YORK` / `ROLLOVER` | `JournalEntry` | `src/app/analytics/page.tsx` |

## 7. Admin & System Endpoints

| Method | Path | Auth / Role | Prisma Models | Consuming Frontend File |
| --- | --- | --- | --- | --- |
| `GET` | `/admin/users` | `ADMIN` / `SUPER_ADMIN` (`users:read`) | `User`, `UserRole` | `src/app/admin/users/page.tsx` |
| `PATCH` | `/admin/users/{id}/roles` | **`SUPER_ADMIN` only** (`roles:manage`) | `User`, `UserRole`, `RefreshSession`, `AuditLog` | `src/app/admin/users/page.tsx` |
| `POST` | `/admin/users/{id}/suspend` | **`SUPER_ADMIN` only** (`users:manage`) | `User`, `RefreshSession`, `AuditLog` | `src/app/admin/users/page.tsx` |
| `POST` | `/admin/users/{id}/reactivate` | **`SUPER_ADMIN` only** (`users:manage`) | `User`, `AuditLog` | `src/app/admin/users/page.tsx` |
| `GET` | `/admin/audit-logs` | `ADMIN` / `SUPER_ADMIN` (`audit:read`) | `AuditLog` | `src/app/admin/audit-logs/page.tsx` |
| `GET` | `/admin/ib-verifications` | `ADMIN` / `SUPER_ADMIN` (`ib:review`, legacy) | `IBVerification` | `src/app/admin/legacy-ib/page.tsx` |
| `GET` | `/admin/ib-verifications/{id}` | `ADMIN` / `SUPER_ADMIN` | `IBVerification`, `IBVerificationReview` | `src/app/admin/legacy-ib/page.tsx` |
| `POST` | `/admin/ib-verifications/{id}/{approve,reject,revoke}` | `ADMIN` / `SUPER_ADMIN` | `IBVerification`, `IBVerificationReview` | `src/app/admin/legacy-ib/page.tsx` |
| `GET` | `/admin/memberships` | `ADMIN` / `SUPER_ADMIN` (`membership:admin`) | `Membership` | `src/app/admin/memberships/page.tsx` |
| `POST` | `/admin/memberships/{id}/{approve,revoke,resync}` | `ADMIN` / `SUPER_ADMIN` | `Membership`, `MembershipHistory`, `MembershipSyncAttempt` | `src/app/admin/memberships/page.tsx` |
| `GET` | `/admin/strategies` | `ADMIN` / `SUPER_ADMIN` (`strategies:read`) | `SignalStrategyVersion` | `src/app/admin/strategies/page.tsx` |
| `POST` | `/admin/strategies` | `ADMIN` / `SUPER_ADMIN` (`strategies:manage`) | `SignalStrategyVersion` | `src/app/admin/strategies/page.tsx` |
| `GET` | `/admin/strategies/{id}` | `ADMIN` / `SUPER_ADMIN` | `SignalStrategyVersion` | `src/app/admin/strategies/page.tsx` |
| `POST` | `/admin/strategies/{id}/versions` | `ADMIN` / `SUPER_ADMIN` | `SignalStrategyVersion` | `src/app/admin/strategies/page.tsx` |
| `POST` | `/admin/strategies/{id}/approve` | **`SUPER_ADMIN` only** | `SignalStrategyVersion` | `src/app/admin/strategies/page.tsx` |
| `POST` | `/admin/strategies/{id}/{activate,disable}` | `ADMIN` / `SUPER_ADMIN` (`strategies:activate`) | `SignalStrategyVersion` | `src/app/admin/strategies/page.tsx` |
| `POST` | `/admin/trading/emergency-disable` | `ADMIN` / `SUPER_ADMIN` (`trading:admin`) | `SystemSetting` | `src/app/admin/safety/page.tsx` |
| `POST` | `/admin/trading/emergency-clear` | **`SUPER_ADMIN` only** | `SystemSetting` | `src/app/admin/safety/page.tsx` |
| `GET` | `/admin/jobs/status` | `ADMIN` / `SUPER_ADMIN` (`jobs:admin`) | Redis / BullMQ | `src/app/admin/jobs/page.tsx` |
| `GET` | `/admin/jobs/failed` | `ADMIN` / `SUPER_ADMIN` (`jobs:admin`) | Redis / BullMQ | `src/app/admin/jobs/page.tsx` |
| `POST` | `/admin/jobs/{id}/retry` | `ADMIN` / `SUPER_ADMIN` (`jobs:admin`) | Redis / BullMQ | `src/app/admin/jobs/page.tsx` |
| `POST` | `/admin/jobs/{queue}/{pause,resume}` | `ADMIN` / `SUPER_ADMIN` (`jobs:admin`) | Redis / BullMQ | `src/app/admin/jobs/page.tsx` |
| `GET` | `/health` | Public | — | Optional status footer |
| `GET` | `/ready` | Public (`503` if degraded) | DB / Redis health | Optional ops check |
| `GET` | `/metrics` | Internal / `METRICS_TOKEN` | Prometheus text | **Do NOT call from browser** |
