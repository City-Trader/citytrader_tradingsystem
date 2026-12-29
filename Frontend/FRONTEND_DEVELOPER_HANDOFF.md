# City Trader — Frontend Developer Handoff (Phase 7 Audit)

## 1. Repository Baseline & Audit Scope

- **Repository:** `City-Trader/citytrader_tradingsystem`
- **Branch:** `develop`
- **HEAD Commit:** `2faeb0c502b8b1dff75450bcc72f850063aa8372` (`Merge pull request #19 from City-Trader/feature/phase-6.1-account-journal-finalization`)
- **OpenAPI Contract:** `v0.5.2` — **109 paths / 117 operations** (`Frontend/openapi.v1.json`)
- **Backend CI Baseline:** **145/145** live tests passing across 5/5 GitHub Actions jobs (`trading-core` 35/35, `api` unit 88/88, `api` PG16 + Redis 7 + BullMQ integration 19/19, Python MT5 Bridge 3/3)
- **Prior Frontend Merge:** Commit `3906f61` (`Merge branch 'front' into develop`, adding commit `152ca7e Add frontend application` under `Frontend/`).
- **Pre-existing Local Files Preserved Untouched:** `Backend/docs/phases/PHASE_4_COMPLETION_REPORT.md` (CRLF-only) and `Backend/docs/PHASE_7_BACKEND_INTEGRATION_PLAN.md`.
- **Audit Scope:** Strictly **READ-ONLY**. No application code modified, no dependencies installed, no commits/pushes/merges/deploys performed.

### Comparison Against Reported Phase 6.1 Baseline

The repository matches the reported baseline exactly (`develop @ 2faeb0c502b8b1dff75450bcc72f850063aa8372`, OpenAPI `v0.5.2`, 109 paths / 117 operations). The only structural difference relative to earlier backend-only phases is that `Frontend/` now contains the partner's Next.js 16 application alongside the contract artifacts (`openapi.v1.json`, `postman_collection.json`, `FRONTEND_INTEGRATION.md`).

---

## 2. Actual Existing Frontend Inventory

### Workspace & Configuration Notes

- **Package manager mismatch:** Root repo uses **pnpm** (`pnpm-workspace.yaml` includes `Backend/api`, `Backend/trading-core`, `Backend/shared-types`, `database` — **`Frontend/` is excluded**). `Frontend/` uses **npm** (`Frontend/package-lock.json`, package name `"temp-web"`).
- **Local install status:** `Frontend/node_modules` is **not** installed in this checkout (Windows users must use `npm.cmd` due to PowerShell execution policy).
- **CI coverage gap:** `.github/workflows/ci.yml` validates, lints, builds, and tests `Backend/` and `database/` only; it does **not** lint, typecheck, or build `Frontend/` yet.
- **Installed dependencies (`Frontend/package.json`):** `next@16.5.3`, `react@19.3.1`, `react-dom@19.3.1`, `lightweight-charts@^5.4.0`, `socket.io-client@^4.8.4`, `@base-ui/react@^1.10.0`, `class-variance-authority@^0.7.1`, `cn@^0.5.2`, `lucide-react@^1.96.0`, `shadcn@^4.24.1`, `tailwindcss@4.3.3`, `tw-animate-css@^1.5.0`, `typescript@^5`, `eslint@^10`.
- **Next.js config (`Frontend/next.config.ts`):** Enables `cacheComponents: true`, `partialPrefetching: true`, `experimental.agentFeedback: true`, and Turbopack CSS rules. **Important:** Read `Frontend/AGENTS.md` and `node_modules/next/dist/docs/` before modifying App Router pages, because Next.js 16 introduces breaking behavior relative to older versions.

### Exact File-by-File Inventory

- **Pages (2 total):**
  - `Frontend/src/app/page.tsx` — Default `create-next-app` starter page (`UI_MISSING` for City Trader dashboard).
  - `Frontend/src/app/login/page.tsx` — Working login/logout/`/auth/me` debug card (`API_CONNECTED` for login/logout/me; `UI_INCOMPLETE` — hardcoded `MOCK / DEV` badge and prints raw in-memory `accessToken` on screen; remove raw token display before staging/prod).
- **Layout & Styling:**
  - `Frontend/src/app/layout.tsx` — Wraps app in `<AuthProvider>`, dark theme `#0B0E14`, Geist fonts. **Branding issue:** `<title>` still reads `"City Trader — Bui & Help Trading WebApp"` (rename to **City Trader**).
  - `Frontend/src/app/globals.css` — Tailwind CSS v4 + shadcn/ui tokens.
- **Components (2 total):**
  - `Frontend/src/components/auth-provider.tsx` — React context handling silent refresh on mount, `login`, `logout`, `refreshUser`, and `UserProfile` (`API_PARTIALLY_CONNECTED`: missing `register`, `verifyEmail`, `resendVerification`, `forgotPassword`, `resetPassword`, `changePassword`, `sessions`).
  - `Frontend/src/components/ui/button.tsx` — shadcn/ui button primitive (`UI_COMPLETED`).
- **Libraries & Types (4 files):**
  - `Frontend/src/lib/api.ts` — `apiFetch<T>()` with memory-only `accessToken`, `credentials: 'include'`, deduplicated `refreshPromise`, and automatic single retry on `401`. **Gaps:** `res.json()` crashes on non-JSON CSV downloads (`GET /api/v1/journal/export`); no `FormData`/blob helper; no `X-Request-Id` capture; throws plain `Error` instead of structured `{ code, message, status, requestId }`.
  - `Frontend/src/lib/ws.ts` — `createAppSocket(namespace)` for `/market`, `/account`, `/signals`, `/notifications` using `transports: ['websocket']` and dynamic token callback. **Gaps:** no retry cap on repeated `UNAUTHORIZED` `connect_error` (potential reconnect loop if a valid token fails a permission gate such as `VIP_MEMBERSHIP_REQUIRED` — note `/signals` emits `connect_error` or closes).
  - `Frontend/src/lib/utils.ts` — Class-name utility.
  - `Frontend/src/types/api-schema.d.ts` — Generated OpenAPI TypeScript definitions (`4,547` lines).

### Hardcoded / Mock Data Found in `Frontend/`

- `Frontend/src/app/login/page.tsx`: Hardcoded `MOCK / DEV` badge (should read real `provider` / `connectionState` / `isSimulated` from `GET /api/v1/market/status`).
- `Frontend/src/app/page.tsx`: Stock Next.js template text and external template links.
- No mock market prices, fake signals, fake trades, or direct DB/Redis imports exist in `Frontend/` yet.
- **Note on External Standalone Demo UI:** `city-trader-demo-ui/` (running locally on port `3000` during backend checks) is **outside** this repository and is **not** part of `Frontend/`.

---

## 3. Environment Variables Required by Frontend

Create `Frontend/.env.local` (never commit secrets):

```env
NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
NEXT_PUBLIC_WS_URL=http://localhost:4000
```

- **CORS alignment:** Backend `CORS_ORIGINS` must include the exact frontend origin (e.g. `http://localhost:3000`, or `http://localhost:3000,http://localhost:3001` if running on port `3001`). Cookie refresh requires `credentials: 'include'` and matching `Origin` header (`CSRF_ORIGIN_REJECTED` if mismatched).
- **Forbidden in `Frontend/`:** Never place `DATABASE_URL`, `REDIS_URL`, `MRPC_API_KEY`, `METARPC_*`, `TELEGRAM_BOT_TOKEN`, `SMTP_*`, `JWT_*_SECRET`, `CREDENTIAL_ENCRYPTION_KEY`, or `METRICS_TOKEN` in `NEXT_PUBLIC_*` variables or client bundles.

---

## 4. Mandatory Financial Safety & Data Labeling Rules

Preserve all backend safety invariants in the UI:

- `GLOBAL_TRADING_ENABLED=false`
- `LIVE_TRADING_ENABLED=false`
- `entitlements.tradeExecution=false`
- **No mandatory IB verification.** Target roles are `USER`, `VIP_MEMBER`, `ADMIN`, `SUPER_ADMIN` (`IB_VERIFIED_MEMBER` is deprecated and never auto-promoted to `VIP_MEMBER`).
- **Always distinguish data origin & freshness clearly:**
  - **`MOCK` / `isSimulated: true`** → Amber `SIMULATED / MOCK` badge. **Never** label as `LIVE`.
  - **Broker-supplied `DEMO` (`provider: "METARPC"`, `accountType: "DEMO"`, `isSimulated: false`)** → Show `METARPC · DEMO · READ-ONLY` badge. Demo profit is **NOT** real-money profit; do not claim future performance.
  - **Live market feed (`connectionState === "LIVE"` AND `isSimulated === false`)** → Green `LIVE` badge (only when backend confirms freshness).
  - **`DELAYED`, `STALE`, `DISCONNECTED`, `UNCONFIGURED`, `CONNECTING`, `MARKET_CLOSED`** → Display exact state with quote age (`ageMs`) and warning banner.
- **No live trade execution:** Bulk TP/SL actions run **only** as two-step **Preview → Explicit Confirm** on `MOCK` simulated accounts in non-production. `METARPC` accounts reject bulk actions with `403 LIVE_TRADING_BLOCKED`.
- **String precision:** Render Decimal strings (`balance`, `equity`, `netProfit`, `lotSize`, `ticketId`) carefully — never convert 64-bit MT5 `ticket` IDs with `Number(ticket)`.
- **Upstream read-only disclaimer:** On `METARPC` accounts, display the backend's `dataWarning` / `note` truthfully (upstream terminal-level read-only protection remains `NOT_VERIFIED`).

---

## 5. Team Responsibility Matrix & Frontend Change Requests

### Responsibility Matrix

| Frontend Developer Owns (`Frontend/`) | Backend Developer Owns (`Backend/`, `database/`, Infra) |
| --- | --- |
| UI and UX design | NestJS API (`Backend/api`) |
| Next.js pages, layouts, and components | Prisma schema, migrations, and PostgreSQL 16 |
| API client (`src/lib/api.ts`) & generated types refresh | Authentication, refresh rotation, and RBAC |
| Authentication & profile UI | MetaRPC REST/WS & Python MT5 Bridge |
| Socket.IO client (`src/lib/ws.ts`) & hooks | Business logic & Decimal financial calculations |
| Trading charts (Lightweight Charts v5.4) | Redis 7 caching, locks, rate limiter & BullMQ workers |
| Account, positions & demo trade manager UI | REST OpenAPI & WebSocket contracts |
| VIP membership & signals UI | Backend unit, E2E & PG16/Redis7 CI testing |
| Calendar, notifications & Telegram UI | Docker, Nginx & backend staging infrastructure |
| Journal, analytics & admin UI + Frontend tests | Security controls, audit logs & safety kill switches |

### High-Priority Frontend Change Requests (DO NOT IMPLEMENT in Backend PRs)

1. **Remove raw `accessToken` display** on `Frontend/src/app/login/page.tsx`.
2. **Replace hardcoded `MOCK / DEV` badge** on `Frontend/src/app/login/page.tsx` with real `GET /api/v1/market/status` state.
3. **Add non-JSON / CSV download helper** in `Frontend/src/lib/api.ts` (current `res.json()` crashes on `GET /api/v1/journal/export`).
4. **Add auth retry cap & non-retryable error guard** in `Frontend/src/lib/ws.ts` (`VIP_MEMBERSHIP_REQUIRED`, `EMAIL_VERIFICATION_REQUIRED`, `ACCOUNT_DISABLED`, max 1–2 refresh retries on `UNAUTHORIZED`).
5. **Update branding title** in `Frontend/src/app/layout.tsx` from `"City Trader — Bui & Help Trading WebApp"` to **City Trader**.
6. **Rename package name** in `Frontend/package.json` from `"temp-web"` to a proper City Trader name (keep separate `npm` + `package-lock.json` unless workspace migration is approved).
7. **Add route-level permission controls** (no IB gate; `VIP_MEMBER` for `/signals`; `ADMIN`/`SUPER_ADMIN` for `/admin`; `SUPER_ADMIN` for approval/emergency-clear actions).
8. **Coordinate Frontend CI workflow** (`npm ci`, `eslint`, `tsc --noEmit`, `next build` in `Frontend/` — Backend/DevOps + Frontend Developer).

## 6. Backend Change Requests & Phase 7B–7E Updates (`OpenAPI v0.5.3`)

1. **RESOLVED (Phase 7B) — Admin user role assignment & suspension routes:** Implemented `PATCH /api/v1/admin/users/{id}/roles`, `POST /api/v1/admin/users/{id}/suspend`, and `POST /api/v1/admin/users/{id}/reactivate` (**`SUPER_ADMIN` only**; preserves `roles:manage` and `users:manage`). See [ADMIN_API_INTEGRATION_GUIDE.md](../Backend/docs/ADMIN_API_INTEGRATION_GUIDE.md).
2. **RESOLVED (Phase 7C) — Custom `NewsAlertRule` CRUD endpoints:** Implemented `GET/POST /api/v1/news-alerts/rules` and `GET/PATCH/DELETE /api/v1/news-alerts/rules/{id}` over the existing Prisma model (no migration needed). See [NEWS_ALERT_RULE_API_GUIDE.md](../Backend/docs/NEWS_ALERT_RULE_API_GUIDE.md).
3. **Frontend Type Refresh Required:** Re-generate `Frontend/src/types/api-schema.d.ts` from `Frontend/openapi.v1.json` (`v0.5.3`, **114 paths / 125 operations**).
4. **Frontend CI pipeline (remaining):** `.github/workflows/ci.yml` does not run `npm ci`, `eslint`, `tsc --noEmit`, or `next build` for `Frontend/` yet.
5. **Unused legacy file cleanup (non-blocking):** `Backend/api/src/websocket/private-namespaces.gateway.ts` is not registered in `WebsocketModule`.
6. **Production `METRICS_TOKEN` / internal scraping only:** `/api/v1/metrics` is for ops monitoring, **not** Frontend UI consumption.
7. **Package metadata rebrand (non-blocking):** `Frontend/package.json` name `"temp-web"` and `Frontend/src/app/layout.tsx` title `"Bui & Help"` should be renamed to **City Trader**.

---

## 7. Dependency-Ordered Frontend Roadmap (Phase 7.1–7.12)

1. **Phase 7.1 — Audit & Baseline Setup (DONE via this audit):** Confirm `Frontend/` tree, env vars, `npm.cmd install`, lockfile strategy (keep `npm` in `Frontend/` or align later), and review all 6 handoff docs.
2. **Phase 7.2 — API Client & Full Authentication:** Upgrade `src/lib/api.ts` (typed `ApiError`, text/CSV download helper, optional `AbortSignal`) and `src/lib/ws.ts` (max auth retry cap + typed error handling). Complete `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`, `/profile` (incl. active session revocation & `change-password`). Remove raw token display from `login/page.tsx` and update `layout.tsx` branding to **City Trader**.
3. **Phase 7.3 — Market Data & `/market` WebSocket:** Add shared `src/lib/market-types.ts` + `useMarketSocket` hook consuming `GET /symbols`, `GET /market/status`, `GET /quotes`, and Socket.IO `/market` (`market:subscribe`, `market:sync`, `market:quote`, `market:status`, `market:error`).
4. **Phase 7.4 — Candlestick Chart, Key Levels & Indicators:** Replace starter `src/app/page.tsx` with responsive **Lightweight Charts v5.4** (`addSeries(CandlestickSeries, ...)`, NOT v4 `addCandlestickSeries`), timeframe bar (`M1`–`D1`), symbol switcher, `market:candle`, in-place `market:candle-corrected` update (never duplicate bars!), `isIncomplete` indicator, `GET /key-levels/:symbol` + `market:key-levels` price lines, and `GET /indicators/:symbol` panel.
5. **Phase 7.5 — Risk Calculator & VIP Signals:** Build `/risk` (`POST /risk/estimate`, `POST /risk/average-entry`, `GET /risk/symbol-specs/:symbol`, USD/USC confirmation checkbox, non-guaranteed risk disclaimer) and `/signals` (`GET /signals*`, `/signals` WS, `VIP_MEMBERSHIP_REQUIRED` upsell/locked state for non-VIP `USER`).
6. **Phase 7.6 — Account Synchronization & Positions:** Build `/accounts` (`GET /accounts/providers/status`, `POST /accounts/connect`, `POST /accounts/:id/sync`, `GET /accounts/:id/positions`, `GET /accounts/:id/exposure`, `GET /accounts/:id/history`, `/account` WS room). Render `MOCK` vs `METARPC DEMO READ-ONLY` badges faithfully.
7. **Phase 7.7 — Demo Trade Manager UI (`MOCK` Only):** Add two-step **Preview → Confirm** panel on `/accounts/[id]/trade-manager` (`bulk-actions/preview`, `confirm`, `cancel`, `reconcile`, `breakeven-policy/evaluate`, `trading/safety-status`). Hard-disable all execution controls when `isSimulated === false` or `globalTradingEnabled === false` / emergency stop active.
8. **Phase 7.8 — Economic Calendar & Notifications:** Build `/calendar` (`GET /economic-calendar/{events,upcoming,status,:id}`) and notification bell/drawer + `/notifications` preferences (`GET /notifications`, `unread-count`, `read`, `read-all`, `preferences`, `/notifications` WS with `notifications:sync` replay).
9. **Phase 7.9 — Telegram Linking & VIP Membership:** Build `/settings/telegram` (`POST/GET/DELETE /telegram/link|status`) and `/membership` (`GET /membership/me`, `GET /membership/status`). Zero payment pricing invented; no IB requirement.
10. **Phase 7.10 — Trading Journal & Analytics:** Build `/journal` (`entries` CRUD, CSV `import/preview` → `import/confirm`, `import/broker-history`, CSV `export` via blob helper) and `/analytics` (`overview`, `pnl-curve`, `drawdown`, `daily`, `weekly`, `monthly`, `symbols`, `strategies`, `sessions` with empty-state & `ZERO_LOSS_TRADES` handling).
11. **Phase 7.11 — Admin Dashboard (`ADMIN` / `SUPER_ADMIN`):** Build `/admin` with role-gated sections: users (read-only list), audit logs, memberships (`approve`/`revoke`/`resync`), strategies (`create`/`version`/`approve`/`activate`/`disable`), jobs (`status`/`failed`/`retry`/`pause`/`resume`), manual calendar events + sync, emergency stop/clear, and deprecated legacy IB read-only archive.
12. **Phase 7.12 — E2E Testing & Integration Acceptance:** Execute [FRONTEND_TESTING_CHECKLIST.md](./FRONTEND_TESTING_CHECKLIST.md), add `Frontend/` CI build/lint/typecheck steps (Backend/DevOps CR), run Playwright/RTL smoke tests against live backend (`MOCK` and `METARPC` modes), and request owner sign-off.

---

## 8. Companion Handoff Documents

- [FRONTEND_INTEGRATION_TASKS.md](./FRONTEND_INTEGRATION_TASKS.md) — Master task tracker (all 34 features)
- [FRONTEND_API_MAPPING.md](./FRONTEND_API_MAPPING.md) — All 109 OpenAPI paths / 117 operations mapped
- [FRONTEND_WEBSOCKET_MAPPING.md](./FRONTEND_WEBSOCKET_MAPPING.md) — All 4 Socket.IO namespaces & replay rules
- [FRONTEND_DATABASE_MAPPING.md](./FRONTEND_DATABASE_MAPPING.md) — Architecture boundaries & Prisma model mapping
- [FRONTEND_TESTING_CHECKLIST.md](./FRONTEND_TESTING_CHECKLIST.md) — Security, financial-accuracy & E2E QA checklist
- [FRONTEND_INTEGRATION.md](./FRONTEND_INTEGRATION.md) — Earlier contract addendum (preserved)
- [openapi.v1.json](./openapi.v1.json) & [postman_collection.json](./postman_collection.json) — Machine-readable contracts
