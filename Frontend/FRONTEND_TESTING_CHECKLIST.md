# City Trader — Frontend Testing & Integration Acceptance Checklist

Run against **Backend `http://localhost:4000`** in both `MOCK` mode and (when authorized) `METARPC` read-only `DEMO` mode. Do **not** execute real-money trades or create billable MetaRPC terminals.

## 1. Build, Typecheck & Security Hygiene

- [ ] `cd Frontend && npm.cmd install` completes cleanly (decide npm vs pnpm workspace strategy).
- [ ] `npm.cmd run lint`, `npx tsc --noEmit`, and `npm.cmd run build` pass with `0` errors.
- [ ] Zero secrets or backend-only env vars (`MRPC_API_KEY`, `DATABASE_URL`, `REDIS_URL`, `METARPC_*`, `JWT_*`, `TELEGRAM_BOT_TOKEN`, `METRICS_TOKEN`) appear in `Frontend/` or compiled `.next/` bundle.
- [ ] Zero JWT access tokens stored in `localStorage`, `sessionStorage`, or rendered visibly on `/login`.
- [ ] `Frontend/src/app/layout.tsx` title updated to **City Trader** (no `"Bui & Help"`).
- [ ] `Frontend/` CI job added to `.github/workflows/ci.yml` (Backend/DevOps CR).

## 2. Authentication, Sessions & RBAC

- [ ] Register → email verification notice → verify token works once → resend enforces cooldown.
- [ ] Login sets `HttpOnly` refresh cookie; page reload silently restores session via `/auth/refresh` + `/auth/me`.
- [ ] Forgot-password returns generic success; reset-password revokes old sessions.
- [ ] Change-password and single/all session revocation disconnect active WebSockets immediately.
- [ ] Standard verified `USER` can access charts, key levels, indicators, risk calc, calendar, journal, analytics, and account sync (**no IB verification required**).
- [ ] Non-VIP `USER` receives `VIP_MEMBERSHIP_REQUIRED` cleanly on `/signals` REST & WS (zero infinite reconnect loop).
- [ ] Non-admin users cannot access `/admin/*` UI or actions.

## 3. Market Data, Real-Time Chart & Honest Status Badges

- [ ] `GET /symbols`, `/quotes`, `/candles`, `/market/status` load without errors.
- [ ] **Lightweight Charts v5.4** renders sorted unique OHLC bars across `M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1`.
- [ ] Live `market:quote` updates Bid/Ask/Spread formatted by `digits`; live `market:candle` updates active bar smoothly.
- [ ] `market:candle-corrected` updates the existing bar **in place** by original `candle.time` (zero duplicate timestamps).
- [ ] `candle.isIncomplete === true` displays a clear warning indicator.
- [ ] Reconnect emits `market:sync`; `snapshotRequired: true` reloads REST candles cleanly.
- [ ] `MOCK` mode shows amber **`SIMULATED / MOCK`** badge — **never** `LIVE`.
- [ ] `METARPC` fresh feed shows green **`LIVE`** + `provider: METARPC` + `brokerServer: MetaQuotes-Demo`.
- [ ] Stopping backend transitions badge immediately away from `LIVE` to `DISCONNECTED` / `STALE`.
- [ ] Key Levels overlay toggles cleanly (`PDH`/`PDL`/`MLP`, current session high/low, prev week) without duplicate price lines.

## 4. Risk Calculator & VIP Signals

- [ ] `accountCurrencyConfirmed=true` required before USD/USC calculation.
- [ ] `STALE` symbol specs (`503 RISK_SPEC_UNAVAILABLE`) disable sizing and display clear refresh warning.
- [ ] Risk disclaimer explicitly states estimated risk is **not** a guaranteed maximum loss.
- [ ] Signals show lifecycle events and `SIMULATED` badges when applicable; zero execute-trade buttons.

## 5. Broker Accounts, Positions & Demo Trade Manager

- [ ] Unverified email user blocked from `/accounts/connect` (`403 EMAIL_VERIFICATION_REQUIRED`).
- [ ] `LIVE` account type blocked (`403 LIVE_TRADING_BLOCKED`).
- [ ] Mismatched `METARPC` login blocked (`403 FORBIDDEN`, `0` orphan rows).
- [ ] Cross-tenant `/accounts/:id`, `/sync`, `/analytics?accountId=` return `404`.
- [ ] `METARPC` `DEMO` account shows `isSimulated: false`, `DEMO`, `READ-ONLY`, and backend `dataWarning` noting upstream terminal read-only status `NOT_VERIFIED`.
- [ ] Bulk TP/SL controls are **strictly disabled** on `METARPC` accounts (`403 LIVE_TRADING_BLOCKED`).
- [ ] On `MOCK` accounts, two-step **Preview → Confirm** enforces expiry countdown and `NEEDS_RECONCILIATION` reconciliation flow.
- [ ] MT5 64-bit ticket IDs remain strings everywhere (never `Number(ticket)`).

## 6. Calendar, Notifications, Telegram, VIP Membership

- [ ] Economic calendar renders `HEALTHY`/`STALE`/`MOCK` state and `actual: null` before release.
- [ ] `/notifications` WS updates unread count live, supports `notifications:sync` replay, and updates membership immediately on `membership:updated`.
- [ ] Telegram linking displays `TELEGRAM_NOT_CONFIGURED` / `MOCK` cleanly when bot token is absent.
- [ ] VIP membership page shows status, expiry, history, and Telegram sync state (zero fabricated subscription prices).

## 7. Trading Journal, Broker-History Import & Analytics

- [ ] Manual entry CRUD works; imported entries keep financial fields immutable while allowing note/emotion/tag edits.
- [ ] CSV import runs Preview → Confirm and reports duplicate/error rows accurately.
- [ ] `GET /journal/export` downloads raw `text/csv` cleanly (no JSON parse crash).
- [ ] `POST /journal/import/broker-history` shows `503` on `MOCK`, excludes balance deposits (`skippedBalanceDeals`), and deduplicates repeat imports (`importedCount: 0`, `deduplicatedCount: N`).
- [ ] Analytics handles `EMPTY` (`completeness: "EMPTY"`, `winRatePercent: null`, `profitFactor: null`), `ZERO_LOSS_TRADES` (`profitFactor: null`), and always displays `trueEquityDrawdown: null` honestly.
- [ ] `DEMO` profit is explicitly labeled **DEMO — not real-money profit**, with no claim of future trading performance.

## 8. Admin Console

- [ ] `ADMIN` can inspect users, audit logs, memberships, jobs, manual calendar events, and trigger emergency stop.
- [ ] `SUPER_ADMIN`-only controls (`users/:id/roles`, `users/:id/suspend`, `users/:id/reactivate`, `strategies/:id/approve`, `emergency-clear`) are hidden/disabled for regular `ADMIN` (backend returns `403`).
- [ ] Role update & suspend modals require a `reason` (min 5 chars), handle `409 CONFLICT` / `409 INVALID_MEMBERSHIP_TRANSITION` cleanly, and confirm suspended users cannot log in (`403 ACCOUNT_DISABLED`).
- [ ] Deprecated legacy IB views are read-only archive only (not required for user onboarding).

## 9. Custom News Alert Rules (`Phase 7C`)

- [ ] Create/list/update/delete custom rules via `/api/v1/news-alerts/rules` with valid ISO currencies, offsets `[0,5,15,30,60,120,1440]`, and channels `IN_APP` / `TELEGRAM`.
- [ ] Cross-tenant rule access returns `404`; exceeding per-user cap returns `400 VALIDATION_ERROR`.
- [ ] `TELEGRAM` channel displays fail-closed notice when Telegram is disabled or unlinked.
