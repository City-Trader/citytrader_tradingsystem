# REST API Contract

**Base URL:** `/api/v1`  
**Content-Type:** `application/json` (except `/api/v1/metrics` which defaults to Prometheus `text/plain; version=0.0.4`)  
**Timestamps:**

- Candle `time`: Unix epoch **seconds** (UTC) — compatible directly with TradingView Lightweight Charts.
- Tick/quote `time_msc`: Unix epoch **milliseconds** (UTC).
- Audit/API metadata timestamps: ISO-8601 UTC strings.

## Response Envelopes

### Success Envelope

```json
{
  "success": true,
  "data": {},
  "meta": {},
  "requestId": "req-uuid"
}
```

### Error Envelope

```json
{
  "success": false,
  "error": {
    "code": "FEED_STALE",
    "message": "Market data is temporarily stale.",
    "details": null
  },
  "requestId": "req-uuid"
}
```

### Stable Error Codes

`VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `INTERNAL_ERROR`, `FEED_STALE`, `FEED_DISCONNECTED`, `MARKET_CLOSED`, `INVALID_SYMBOL`, `INVALID_TIMEFRAME`, `INVALID_VOLUME`, `BROKER_UNAVAILABLE`, `PROVIDER_NOT_CONFIGURED`, `SUBSCRIPTION_LIMIT_EXCEEDED`, `NOT_IMPLEMENTED_YET`, `EMAIL_VERIFICATION_REQUIRED`, `VERIFICATION_TOKEN_INVALID`, `VERIFICATION_TOKEN_EXPIRED`, `VERIFICATION_COOLDOWN_ACTIVE`, `VERIFICATION_ATTEMPTS_EXCEEDED`, `ACCOUNT_DISABLED`, `SESSION_REVOKED`, `INVALID_CREDENTIALS`, `EMAIL_ALREADY_REGISTERED`, `IB_VERIFICATION_REQUIRED`, `IB_ALREADY_PENDING`, `INVALID_IB_TRANSITION`, `IB_ACCOUNT_CONFLICT`, `CSRF_ORIGIN_REJECTED`.

---

## Implemented Endpoints (Phase 1, Phase 2 & Phase 3)

**OpenAPI Contract Version:** `0.3.0` (`Frontend/openapi.v1.json`, `50` paths / `52` operations) — all `32` Phase 1–3 paths preserved verbatim.

### Authentication (`/api/v1/auth`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/auth/register` | Public (throttled) | Register user (`USER` role, unverified email), creates verification challenge |
| `POST` | `/auth/email/verify` | Public (throttled) | Consume single-use verification token |
| `POST` | `/auth/email/resend` | Optional JWT / `{ email }` (throttled) | Resend verification email with cooldown; generic unauth response |
| `POST` | `/auth/login` | Public (throttled) | Argon2id login; returns short-lived JWT access token + HttpOnly refresh cookie |
| `POST` | `/auth/refresh` | Refresh Cookie + CSRF Origin check | Atomic refresh token rotation with reuse-detection family revocation |
| `POST` | `/auth/logout` | Refresh Cookie + CSRF Origin check | Revokes current session & clears cookie |
| `POST` | `/auth/logout-all` | Bearer JWT + CSRF Origin check | Revokes all active sessions & bumps `tokenVersion` |
| `GET` | `/auth/me` | Bearer JWT | Returns safe user profile, roles, permissions, `ibStatus`, `entitlements` |
| `POST` | `/auth/forgot-password` | Public (throttled) | Always returns generic `200`; sends hashed single-use reset challenge if eligible |
| `POST` | `/auth/reset-password` | Public (throttled) | Consumes reset token, updates password, revokes all active sessions |
| `POST` | `/auth/change-password` | Bearer JWT | Requires `currentPassword`; updates password & revokes all sessions |

### User Profile & Sessions (`/api/v1/users`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/users/me` | Bearer JWT | Profile + roles + entitlements |
| `PATCH` | `/users/me` | Bearer JWT | Update `fullName`, `timezone`, `preferredLocale` only (no mass assignment) |
| `GET` | `/users/me/sessions` | Bearer JWT | List active sessions (`isCurrent` flag) |
| `DELETE` | `/users/me/sessions/:id` | Bearer JWT | Revoke owned active session (also drops live WS sockets) |

### IB Verification (`/api/v1/ib`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/ib/verify` | JWT + Verified Email + `ib:submit` | Submit `{ mt5AccountId, brokerServer, email }` (never accepts MT5 password) |
| `GET` | `/ib/status` | JWT + `ib:read:own` | Latest IB verification record or `{ status: "NONE" }` |
| `GET` | `/ib/history` | JWT + `ib:read:own` | Full immutable submission & review history for current user |

### Admin Management (`/api/v1/admin`)

All endpoints require `ADMIN` or `SUPER_ADMIN` role + explicit permission.

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| `GET` | `/admin/ib-verifications` | `ib:review` | Paginated list (`page`, `limit`, `status`, `mt5AccountId`, `from`, `to`) |
| `GET` | `/admin/ib-verifications/:id` | `ib:review` | Verification detail + immutable `reviews` history |
| `POST` | `/admin/ib-verifications/:id/approve` | `ib:review` | `PENDING → VERIFIED` (`evidenceReference` required); atomically grants `IB_VERIFIED_MEMBER` |
| `POST` | `/admin/ib-verifications/:id/reject` | `ib:review` | `PENDING → REJECTED` (`reason` required) |
| `POST` | `/admin/ib-verifications/:id/revoke` | `ib:review` | `VERIFIED → REVOKED` (`reason` required); atomically removes `IB_VERIFIED_MEMBER` |
| `GET` | `/admin/users` | `users:read` | Paginated safe user list (never hashes/tokens) |
| `GET` | `/admin/audit-logs` | `audit:read` | Paginated immutable redacted audit trail |

*(Note: Market endpoints below are governed by `MARKET_ACCESS_POLICY`: `PUBLIC_MOCK` only in non-prod with `MOCK` + `MARKET_WS_PUBLIC_MOCK=true`; `AUTHENTICATED` or `IB_VERIFIED` otherwise. IB verification NEVER grants `tradeExecution`.)*

### System & Observability

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/health` | Public | Liveness probe, uptime, environment, active persistence/cache/market driver modes |
| `GET` | `/api/v1/ready` | Public | Readiness probe (verifies PostgreSQL & Redis connectivity in default mode; reports `memory` explicitly in non-prod dev mode; returns `503` when dependencies are down) |
| `GET` | `/api/v1/metrics` | Public (restrict internally at Nginx in prod) | Prometheus text metrics: HTTP request counts/latency, WS clients/subscriptions, quote age, feed disconnects, dropped/duplicate ticks, DB/Redis status |
| `GET` | `/api/docs` | Dev / `SWAGGER_ENABLED=true` | Interactive Swagger UI |
| `GET` | `/api/docs-json` | Dev / `SWAGGER_ENABLED=true` | OpenAPI 3.0 JSON spec |

### Market Data

#### `GET /api/v1/symbols`

Query params: `enabled` (`true|false`), `category` (`METALS|FOREX|INDICES|CRYPTO`).

Returns array of broker-aware symbol specifications:

```json
{
  "success": true,
  "data": [
    {
      "canonicalSymbol": "XAUUSD",
      "brokerSymbol": "XAUUSD",
      "brokerServer": "MOCK-DEMO-01",
      "provider": "MOCK",
      "description": "Gold vs US Dollar (Simulated Mock Specification)",
      "category": "METALS",
      "baseCurrency": "XAU",
      "quoteCurrency": "USD",
      "digits": 2,
      "point": "0.01",
      "tickSize": "0.01",
      "tickValue": "1.00",
      "contractSize": "100",
      "minLot": "0.01",
      "maxLot": "100",
      "lotStep": "0.01",
      "stopsLevelPoints": 30,
      "freezeLevelPoints": 10,
      "defaultSpreadPoints": "30",
      "commissionPerLot": "7.00",
      "priceBasis": "BID",
      "isMockSpec": true,
      "isEnabled": true,
      "minEntitlementTier": "PUBLIC_MOCK",
      "tradingSessions": {
        "timezone": "Etc/GMT-2",
        "weeklyOpenUtc": "Sun 22:00",
        "weeklyCloseUtc": "Fri 22:00",
        "dailyBreakUtc": "22:00-23:00"
      }
    }
  ],
  "meta": {
    "count": 1,
    "provider": "MOCK",
    "isSimulated": true
  },
  "requestId": "..."
}
```

#### `GET /api/v1/symbols/:symbol`

Returns single symbol spec or `404` with `INVALID_SYMBOL`.

#### `GET /api/v1/candles`

Query params:

- `symbol` (required, e.g., `XAUUSD`)
- `tf` or `timeframe` (required, one of `M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1`)
- `limit` (optional, default `500`, min `1`, max `1000`)
- `from` (optional, Unix seconds UTC inclusive)
- `to` (optional, Unix seconds UTC exclusive)

Returns candles sorted **oldest-first** for Lightweight Charts `series.setData()`:

```json
{
  "success": true,
  "data": [
    {
      "time": 1760000100,
      "open": 3635.4,
      "high": 3637.0,
      "low": 3634.9,
      "close": 3636.29,
      "volume": 48,
      "isClosed": true
    }
  ],
  "meta": {
    "symbol": "XAUUSD",
    "brokerSymbol": "XAUUSD",
    "brokerServer": "MOCK-DEMO-01",
    "timeframe": "M5",
    "priceBasis": "BID",
    "source": "MOCK",
    "isSimulated": true,
    "connectionState": "MOCK",
    "marketStatus": "OPEN",
    "count": 500,
    "cacheHit": true,
    "serverTimeMsc": 1760000400000,
    "lastUpdatedMsc": 1760000399900,
    "latestSequence": 142
  },
  "requestId": "..."
}
```

Returns `400 INVALID_SYMBOL` / `INVALID_TIMEFRAME` on invalid inputs. Returns `503 FEED_DISCONNECTED` if upstream is unavailable and no cached/persisted snapshot exists.

#### `GET /api/v1/quotes`

Query params:

- `symbol` (optional; single symbol like `XAUUSD` or comma-separated list `XAUUSD`; if omitted returns all enabled symbols)

```json
{
  "success": true,
  "data": {
    "symbol": "XAUUSD",
    "brokerSymbol": "XAUUSD",
    "brokerServer": "MOCK-DEMO-01",
    "bid": 3635.99,
    "ask": 3636.29,
    "spread": 0.3,
    "digits": 2,
    "time_msc": 1760000100123,
    "source": "MOCK",
    "marketStatus": "OPEN",
    "connectionState": "MOCK",
    "isSimulated": true,
    "ageMs": 240,
    "sequence": 142
  },
  "requestId": "..."
}
```

*(When multiple symbols or no `symbol` param is passed, `data` is an array of quote objects.)*

#### `GET /api/v1/market/status`

Returns real-time market feed health, capability flags, latency metrics, session state, and honesty flag (`isSimulated`).

```json
{
  "success": true,
  "data": {
    "provider": "MOCK",
    "brokerServer": "MOCK-DEMO-01",
    "connectionState": "MOCK",
    "marketStatus": "OPEN",
    "isSimulated": true,
    "priceBasis": "BID",
    "quoteAgeMs": 180,
    "avgFeedLatencyMs": 1.4,
    "lastFeedLatencyMs": 1.1,
    "p95FeedLatencyMs": 3.2,
    "acceptedTicks": 12450,
    "duplicateTicks": 0,
    "droppedOutOfOrderTicks": 0,
    "reconnectCount": 0,
    "activeSubscriptions": 3,
    "connectedClients": 1,
    "capabilities": {
      "realtimeTicks": true,
      "historicalCandles": true,
      "symbolSpecs": true,
      "tradingSessions": true,
      "ibApiVerification": false,
      "liveTrading": false
    },
    "dataWarning": "SIMULATED MOCK DATA — NOT REAL BROKER MARKET PRICES.",
    "serverTimeMsc": 1760000100303
  },
  "requestId": "..."
}
```

---

## Phase 4 Endpoints (Key Levels, Indicators, Strategies, Signals & Risk)

### Key Levels & Indicators (`/api/v1/key-levels`, `/api/v1/indicators`)

| Method | Path | Auth / Permission | Description |
| --- | --- | --- | --- |
| `GET` | `/key-levels` | JWT + `key-levels:read` | PDH/PDL/MLP/Daily Open/Current Day H/L/PWH/PWL for enabled symbols |
| `GET` | `/key-levels/:symbol` | JWT + `key-levels:read` | Broker-session-aware key levels for one symbol (`?timeframe=M5&minPreviousBars=...`) |
| `GET` | `/indicators` | JWT + `key-levels:read` | Closed-bar deterministic `SMA`, `EMA`, `ATR`, `RSI`, `ROLLING_HIGH_LOW` |
| `GET` | `/indicators/:symbol` | JWT + `key-levels:read` | Closed-bar indicators for one symbol with configurable periods & warm-up status |

### Signals (`/api/v1/signals`)

All endpoints require JWT + verified email + `IB_VERIFIED_MEMBER` (or `ADMIN`/`SUPER_ADMIN`). Static paths precede `:id`.

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| `GET` | `/signals` | `signals:read` | Paginated signals (`symbol`, `timeframe`, `status`, `strategyCode`, `from`, `to`) |
| `GET` | `/signals/active` | `signals:read` | Active non-terminal signals (`PENDING`, `ACTIVE`, `TP1_HIT`) |
| `GET` | `/signals/history` | `signals:history:read` | Terminal history (`TP2_HIT`, `SL_HIT`, `EXPIRED`, `CANCELLED`) |
| `GET` | `/signals/:id` | `signals:read` | Single signal detail |
| `GET` | `/signals/:id/events` | `signals:history:read` | Immutable ordered `SignalLifecycleEvent` audit history |

### Risk Calculator (`/api/v1/risk`)

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| `POST` | `/risk/estimate` | `risk:estimate` | Pure Decimal USD/USC sizing (`RISK_PERCENTAGE`, `FIXED_RISK_AMOUNT`, `LOT_SIZE_ESTIMATE`), downward lot-step grid |
| `POST` | `/risk/average-entry` | `risk:estimate` | Weighted average entry grouped strictly by `(symbol, direction, contractSize)` |
| `GET` | `/risk/symbol-specs/:symbol` | `risk:estimate` | Broker symbol risk specs (`isMockSpec`, `specFreshness`, tick/lot/commission) |

### Admin Strategy Registry (`/api/v1/admin/strategies`)

| Method | Path | Role / Permission | Description |
| --- | --- | --- | --- |
| `GET` | `/admin/strategies` | `ADMIN`/`SUPER_ADMIN`, `strategies:read` | List versioned strategies & approval states |

---

## Phase 5 Endpoints (City Trader MT5 Account & Simulated Bulk Trade Manager)

> All endpoints enforce strict per-user tenant isolation (`404 ACCOUNT_NOT_FOUND` on cross-tenant access). Live/real broker execution remains strictly disabled (`GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`).

### Broker Accounts & Positions (`/api/v1/accounts`)

| Method | Path | Auth / Permission | Description |
| --- | --- | --- | --- |
| `GET` | `/accounts/providers/status` | JWT | Provider capability & trading safety status (no secrets) |
| `POST` | `/accounts/connect` | JWT + Verified Email + `accounts:manage:own` | Link simulated `DEMO`/`CENT_DEMO` (`MOCK`); non-`MOCK` returns `503 PROVIDER_NOT_CONFIGURED` |
| `GET` | `/accounts` | JWT + `accounts:read:own` | List authenticated user's linked broker accounts |
| `GET` | `/accounts/:id` | JWT + `accounts:read:own` | Retrieve single owned account (no credentials returned) |
| `POST` | `/accounts/:id/sync` | JWT + `accounts:read:own` | Sync balance, equity, margin, open positions, and closed history |
| `DELETE` | `/accounts/:id` | JWT + `accounts:manage:own` | Soft-delete owned account and purge encrypted credentials |
| `GET` | `/accounts/:id/positions` | JWT + `accounts:read:own` | Open positions, pending orders, and weighted average entry prices |
| `GET` | `/accounts/:id/exposure` | JWT + `accounts:read:own` | Net/hedged volume, gross notional exposure, margin level %, per-symbol breakdown |
| `GET` | `/accounts/:id/history` | JWT + `accounts:read:own` | Paginated closed positions/deals |

### Bulk Trade Manager (`/api/v1/trading`, `/api/v1/accounts/:id/bulk-actions`, `/api/v1/admin/trading`)

| Method | Path | Auth / Permission | Description |
| --- | --- | --- | --- |
| `GET` | `/trading/safety-status` | JWT | Global/live trading safety flags, emergency stop state, and provider readiness |
| `POST` | `/accounts/:id/breakeven-policy/evaluate` | JWT + `trading:preview:own` | Read-only deterministic Auto Breakeven policy evaluator (never auto-executes) |
| `POST` | `/accounts/:id/bulk-actions/preview` | JWT + `trading:preview:own` | Create expiring preview with `stopsLevel`/`freezeLevel`/lot validation |
| `POST` | `/accounts/:id/bulk-actions/confirm` | JWT + `trading:execute:demo` | Confirm & execute simulated demo action (`confirm: true` + idempotency + atomic lock) |
| `POST` | `/accounts/:id/bulk-actions/:actionId/cancel` | JWT + `trading:preview:own` | Cancel unused `PREVIEWED` trade action |
| `POST` | `/accounts/:id/bulk-actions/:actionId/reconcile` | JWT + `trading:preview:own` | Reconcile `NEEDS_RECONCILIATION` tickets against provider state (no blind retry) |
| `GET` | `/accounts/:id/bulk-actions` | JWT + `accounts:read:own` | Paginated trade action history |
| `GET` | `/accounts/:id/bulk-actions/:actionId` | JWT + `accounts:read:own` | Single trade action with per-ticket results |
| `POST` | `/admin/trading/emergency-disable` | `ADMIN`/`SUPER_ADMIN` + `trading:admin` | Activate multi-instance emergency execution halt |
| `POST` | `/admin/trading/emergency-clear` | `SUPER_ADMIN` + `trading:admin` | Clear emergency halt (live trading remains strictly disabled) |
| `GET` | `/admin/strategies/:id` | `ADMIN`/`SUPER_ADMIN`, `strategies:read` | Get strategy version details |
| `POST` | `/admin/strategies` | `ADMIN`/`SUPER_ADMIN`, `strategies:manage` | Create immutable `DRAFT` strategy (never auto-active) |
| `POST` | `/admin/strategies/:id/versions` | `ADMIN`/`SUPER_ADMIN`, `strategies:manage` | Create new version under same strategy code |
| `POST` | `/admin/strategies/:id/approve` | `SUPER_ADMIN`, `strategies:activate` | Transition `DRAFT → APPROVED` (blocks `requiresOwnerRules=true`) |
| `POST` | `/admin/strategies/:id/activate` | `ADMIN`/`SUPER_ADMIN`, `strategies:activate` | Activate approved strategy (refuses unapproved & prod test fixtures) |
| `POST` | `/admin/strategies/:id/disable` | `ADMIN`/`SUPER_ADMIN`, `strategies:activate` | Disable strategy immediately |

---

## Phase 6 Endpoints (OpenAPI `v0.5.0` — 109 Paths / 117 Operations)

| Module | Endpoints |
| --- | --- |
| Economic Calendar | `GET /economic-calendar/events`, `GET /economic-calendar/upcoming`, `GET /economic-calendar/status`, `GET /economic-calendar/events/:id`, `POST /economic-calendar/events/manual` (`calendar:admin`), `POST /economic-calendar/sync` (`calendar:admin`) |
| Notifications | `GET /notifications`, `GET /notifications/unread-count`, `GET /notifications/preferences`, `PATCH /notifications/preferences`, `PATCH /notifications/read-all`, `PATCH /notifications/:id/read` |
| Telegram | `POST /telegram/link`, `GET /telegram/status`, `DELETE /telegram/link`, `POST /telegram/webhook` (`X-Telegram-Bot-Api-Secret-Token` required) |
| VIP Membership | `GET /membership/me`, `GET /membership/status`, `GET /admin/memberships`, `POST /admin/memberships/:id/approve`, `POST /admin/memberships/:id/revoke`, `POST /admin/memberships/:id/resync` (`membership:admin`) |
| Trading Journal | `POST /journal/entries`, `GET /journal/entries`, `GET /journal/entries/:id`, `PATCH /journal/entries/:id`, `DELETE /journal/entries/:id`, `POST /journal/import/preview`, `POST /journal/import/confirm`, `GET /journal/import/jobs/:id`, `POST /journal/import/broker-history` (`503 BROKER_HISTORY_NOT_AVAILABLE`), `GET /journal/export` |
| Trading Analytics | `GET /analytics/overview`, `GET /analytics/pnl-curve`, `GET /analytics/drawdown`, `GET /analytics/daily`, `GET /analytics/weekly`, `GET /analytics/monthly`, `GET /analytics/symbols`, `GET /analytics/strategies`, `GET /analytics/sessions` |
| Admin Jobs | `GET /admin/jobs/status`, `GET /admin/jobs/failed`, `POST /admin/jobs/:id/retry`, `POST /admin/jobs/:queue/pause`, `POST /admin/jobs/:queue/resume` (`jobs:admin`) |

Note: Legacy reserved routes listed earlier for Phase 5 and Phase 6 are now superseded by the mounted endpoints above.

### Product Requirement Change — IB Verification Removed & `VIP_MEMBER` Role

- **IB verification is no longer required** for any City Trader feature. Legacy `/api/v1/ib/*` endpoints are marked `deprecated: true` and preserved solely for historical records and audit logs (no destructive DB changes).
- Verified-email `USER` accounts access market data/charts, key levels, indicators, risk calculator, economic calendar, news alerts, journal, analytics, and authorized account synchronization.
- Independent `VIP_MEMBER` role (managed via `/api/v1/admin/memberships/*`, default `source: "ADMIN_GRANT"`) grants premium custom signals (`signals:read`, `signals:history:read`) and VIP Telegram eligibility.
- Historical `IB_VERIFIED_MEMBER` users are **not** automatically promoted to `VIP_MEMBER`.
- `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`.

---

## Phase 6.1 Addendum — MetaRPC Provider-Independent Contracts

- **Enum additions (additive, non-breaking):**
  - `MarketDataProviderType`: adds `METARPC` (alongside `MOCK`, `LIRUNEX_OFFICIAL`, `METAAPI`, `MT5_BRIDGE`). Committed default remains `MOCK`.
  - `ConnectionState`: adds `CONNECTING` and `UNCONFIGURED` (alongside `MOCK`, `LIVE`, `DELAYED`, `STALE`, `DISCONNECTED`, `MARKET_CLOSED`).
- **Cache & persistence isolation:** Quote cache keys now include `brokerServer` (`quote:<provider>:<brokerServer>:<symbol>`), matching candle keys (`candles:final:<provider>:<brokerServer>:<symbol>:<timeframe>:<priceBasis>`).
- **Provider readiness:** `GET /api/v1/trading/safety-status` includes `METARPC` health (`configured: false`, `isSimulated: false`, `supportsLiveTrading: false`) while the upstream SDK `LICENSE` review and demo terminal approval remain pending.
- **No trading endpoints added:** `POST /api/v1/journal/import/broker-history` remains `503 BROKER_HISTORY_NOT_AVAILABLE` until an authorized demo PoC verifies closed-position/deal history parity.
- **OpenAPI `v0.5.1` (additive bump from `v0.5.0`):** All 109 paths / 117 operations remain preserved with zero breaking changes. MetaRPC real connectivity is **not** available (`SDK_LICENSE_REVIEW_REQUIRED` & demo PoC pending).
