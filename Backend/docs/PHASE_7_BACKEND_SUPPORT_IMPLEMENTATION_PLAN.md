# City Trader — Phase 7 Backend Support Implementation Plan

> **Status:** `DRAFT — AWAITING OWNER APPROVAL`
> **Rule:** Zero application-code edits are performed until the owner explicitly approves this plan.

## 1. Verified Baseline (`develop`)

- **Branch / Commit:** `develop @ 2faeb0c502b8b1dff75450bcc72f850063aa8372`
- **OpenAPI:** `v0.5.2` — **109 paths / 117 operations**
- **Prisma Schema:** **37 models**, 7 additive migrations through `20261229170000_phase6_1_metarpc_provider`
- **Backend CI:** **5/5 jobs PASS, 145/145 tests PASS** (`trading-core` 35/35, `api` unit 88/88, PG16/Redis7/BullMQ integration 19/19, Python MT5 Bridge 3/3)
- **Safety Defaults Preserved:** `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`, `MARKET_DATA_PROVIDER=MOCK`, `TRADING_ACCOUNT_PROVIDER=MOCK`, `ECONOMIC_CALENDAR_PROVIDER=MOCK`, `METARPC_ENABLED=false`, `METARPC_ALLOW_TERMINAL_CREATION=false`, `METARPC_DELETE_ON_DISCONNECT=false`, `METARPC_DEMO_ONLY=true`, `METARPC_READ_ONLY=true`
- **Pre-existing Local Files Preserved:** `Backend/docs/phases/PHASE_4_COMPLETION_REPORT.md` (CRLF-only) and `Backend/docs/PHASE_7_BACKEND_INTEGRATION_PLAN.md`

## 2. Phase 7A — Documentation-Only PR (`docs/phase-7-frontend-handoff`)

- **Scope:** Review, validate, and publish the 6 Frontend handoff docs plus this plan:
  - `Frontend/FRONTEND_DEVELOPER_HANDOFF.md` (incl. Responsibility Matrix + 8 Frontend CRs)
  - `Frontend/FRONTEND_INTEGRATION_TASKS.md` (all 34 tasks `FE-01`–`FE-34`)
  - `Frontend/FRONTEND_API_MAPPING.md` (all 109 paths / 117 ops)
  - `Frontend/FRONTEND_WEBSOCKET_MAPPING.md` (4 active namespaces)
  - `Frontend/FRONTEND_DATABASE_MAPPING.md` (37 Prisma models & architecture boundaries)
  - `Frontend/FRONTEND_TESTING_CHECKLIST.md`
  - `Backend/docs/PHASE_7_BACKEND_SUPPORT_IMPLEMENTATION_PLAN.md`
- **Commit (after owner approval):** `docs(frontend): finalize Phase 7 developer integration handoff`
- **Gate:** Merge documentation PR to `develop` before branching `feature/phase-7-backend-integration-support`.

## 3. Phase 7B — Backend Administration APIs

After 7A merges, branch `feature/phase-7-backend-integration-support` from updated `develop`.

### Endpoints to Add (in `Backend/api/src/admin/admin.controller.ts` + `UsersService` / `IdentityRepository`)

1. `PATCH /api/v1/admin/users/:id/roles` — `@Roles(RoleName.SUPER_ADMIN)` + `@Permissions('roles:manage')`
   - Body DTO: `{ roles: RoleName[], reason: string }` (non-empty `reason`, min 5 chars, max 500 chars; validated enum array).
   - Guards & invariants:
     - Reject self-promotion / self-role-edit (`403 FORBIDDEN`).
     - Protect final active `SUPER_ADMIN` from losing `SUPER_ADMIN` (`409 CONFLICT` inside DB transaction).
     - Refuse granting `VIP_MEMBER` directly in a way that conflicts with an active `Membership` record (`REVOKED`/`SUSPENDED`/`EXPIRED`) — direct callers to `/admin/memberships/:id/approve|revoke` or enforce atomic reconciliation.
     - Never auto-promote legacy `IB_VERIFIED_MEMBER` to `VIP_MEMBER`.
     - Revoke affected user sessions + bump `tokenVersion` + publish `AUTH_EVENTS_CHANNEL` event so private WebSockets disconnect immediately on privilege drop.
     - Write immutable `AuditLog` (`ADMIN_USER_ROLES_UPDATED`, redacted metadata, `reason`).
2. `POST /api/v1/admin/users/:id/suspend` — `@Roles(RoleName.ADMIN, RoleName.SUPER_ADMIN)` + `@Permissions('users:manage')`
   - Wait: verify least privilege! Currently `users:manage` is granted **only** to `SUPER_ADMIN` in `permissions.constants.ts`. Keep `@Roles(RoleName.SUPER_ADMIN)` + `@Permissions('users:manage')` (unless owner explicitly delegates suspension of non-admin users to `ADMIN`).
   - Body DTO: `{ reason: string }`.
   - Guards: prevent suspending self; prevent suspending the final active `SUPER_ADMIN`; atomic transaction setting `status = SUSPENDED`, revoking all `RefreshSession` rows, bumping `tokenVersion`, publishing WS disconnect event, and recording `AuditLog` (`ADMIN_USER_SUSPENDED`).
3. `POST /api/v1/admin/users/:id/reactivate` — `@Roles(RoleName.SUPER_ADMIN)` + `@Permissions('users:manage')`
   - Body DTO: `{ reason: string }`.
   - Atomic update `status = ACTIVE` + `AuditLog` (`ADMIN_USER_REACTIVATED`). Does **not** restore revoked sessions or VIP entitlements automatically.

- **Database changes:** None required (uses existing `User.status`, `User.tokenVersion`, `UserRole`, `RefreshSession`, `AuditLog`).
- **Tests:** Unit + E2E covering `USER` `403`, `ADMIN` `403`, self-mutation `403`, last-`SUPER_ADMIN` `409`, VIP conflict guard, session revocation, WS disconnect, and `AuditLog` emission.

## 4. Phase 7C — User-Owned `NewsAlertRule` CRUD

Existing Prisma model `NewsAlertRule` (`database/prisma/schema.prisma:969–986`) already supports:
`id`, `userId`, `name`, `currencies`, `categories`, `minimumImpact`, `reminderOffsetsMinutes`, `channels`, `isEnabled`, `createdAt`, `updatedAt`. **No destructive migration needed.**

### Endpoints to Add (`Backend/api/src/news-alerts/news-alerts.controller.ts` + Repository)

- `GET /api/v1/news-alerts/rules` — list authenticated user's rules (`notifications:read`)
- `POST /api/v1/news-alerts/rules` — create rule (`notifications:manage-own`; max configurable `NEWS_ALERT_MAX_RULES_PER_USER=20`)
- `GET /api/v1/news-alerts/rules/:id` — get single owned rule (`404` on cross-tenant)
- `PATCH /api/v1/news-alerts/rules/:id` — update rule, safely cancel obsolete BullMQ jobs, and reschedule upcoming matching events (`404` on cross-tenant)
- `DELETE /api/v1/news-alerts/rules/:id` — delete rule + cancel pending BullMQ jobs (`404` on cross-tenant)

### Guarantees

- Allowed `channels` validated (`IN_APP`, `TELEGRAM` — fail closed gracefully if `TELEGRAM` unconfigured/unlinked).
- Allowed `reminderOffsetsMinutes`: unique integers in `[0, 5, 15, 30, 60, 120, 1440]` (bounded array).
- Reuse `buildNewsDedupeKey(userId, eventId, rule.id, eventVersion, offset, channel)` so rules never send duplicate alerts.
- Respect user's IANA timezone & quiet hours (`isWithinQuietHours`); store all event timestamps in UTC.
- Update `NewsAlertsService.handleCalendarChange()` to evaluate both default `NotificationPreference` and enabled `NewsAlertRule` rows (with repository interface supporting both `MemoryNewsAlertRuleRepository` and `PrismaNewsAlertRuleRepository`).
- **Tests:** Unit, E2E (CRUD, ownership `404`, rule limit `422`/`400`, dedupe), and BullMQ integration (schedule, revise/cancel, reschedule).

## 5. Phase 7D — Opt-In Development Seed Accounts

Extend `database/prisma/seed.ts` (keep default behavior unchanged when `SEED_DEV_ACCOUNTS !== 'true'`):

- Environment gates:
  - `SEED_DEV_ACCOUNTS=false` (default in `.env.example`, `.env.staging.example`, `.env.production.example`)
  - `DEV_SEED_PASSWORD=` (required >= 12 chars when `SEED_DEV_ACCOUNTS=true`; **never** hardcoded, **never** logged)
  - Hard refusal if `NODE_ENV` is `staging` or `production` (throws immediately before touching DB!).
- Idempotent synthetic fixtures (`upsert` by email — never overwrite existing real user rows):
  1. Verified `USER` (`dev.user@citytrader.local`)
  2. Unverified `USER` (`dev.unverified@citytrader.local`)
  3. Active `VIP_MEMBER` (`dev.vip@citytrader.local` + `ACTIVE` `Membership`)
  4. Expired VIP user (`dev.vip-expired@citytrader.local` + `EXPIRED` `Membership`, `USER` role only)
  5. `ADMIN` (`dev.admin@citytrader.local`)
  6. `SUPER_ADMIN` (`dev.superadmin@citytrader.local`)
  7. Legacy `IB_VERIFIED_MEMBER` without VIP entitlement (`dev.legacy-ib@citytrader.local` + historical `IBVerification`)
- Synthetic data clearly marked `isSimulated: true` / `MOCK`:
  - `EconomicEvent` samples (upcoming/released, USD/EUR/GBP)
  - `Notification` samples
  - `BrokerAccount` (`MOCK-DEMO-01`), `PositionSnapshot` (open & closed)
  - `JournalEntry` samples including winning trades, **losing trades**, **commissions**, **swaps**, **partial closes**, plus empty-history user (`dev.unverified` / `dev.user` separate accounts)
- Document secure local setup in `Backend/docs/DEVELOPMENT_ENVIRONMENT_GUIDE.md`.

## 6. Phase 7E — Staging & Production Environment Hardening

Audit findings from current repo:

- `.env.staging.example` and `.env.production.example` are outdated (still reference `BROKER_CREDENTIALS_KEY_B64`, missing Phase 4–6.1 env vars!).
- `env.validation.ts` currently runs strict checks mainly under `NODE_ENV === 'production'`, not `staging`.
- `Backend/api/src/main.ts` does not yet configure explicit `trust proxy` or JSON body size limit (`express.json({ limit })`).

### Changes Planned

1. Sync `.env.example`, `.env.staging.example`, and `.env.production.example` with every validated variable (`CREDENTIAL_ENCRYPTION_KEY`, `CREDENTIAL_ENCRYPTION_KEY_VERSION`, `TRADING_ACCOUNT_PROVIDER`, `DEMO_SIMULATED_TRADING_ENABLED`, `TRADING_PREVIEW_TTL_SEC`, `TRADING_MAX_DATA_AGE_MS`, `ECONOMIC_CALENDAR_PROVIDER`, `TRADING_ECONOMICS_API_KEY`, `CALENDAR_*`, `NEWS_ALERT_*`, `VIP_RECONCILE_INTERVAL_MS`, `WORKERS_EMBEDDED_ENABLED`, `TELEGRAM_*`, `JOURNAL_CSV_*`, `ANALYTICS_CACHE_TTL_SEC`, `METARPC_*`, `SIGNALS_*`, `KEY_LEVELS_*`, `RISK_*`, `METRICS_TOKEN`, `SEED_DEV_ACCOUNTS`, `DEV_SEED_PASSWORD`, `TRUST_PROXY`, `HTTP_JSON_LIMIT`, `SWAGGER_PROTECT_TOKEN?`). Remove outdated `BROKER_CREDENTIALS_KEY_B64` only after confirming zero code references via `git grep`.
2. Extend `env.validation.ts` to enforce staging hardening (`SEED_DEV_ACCOUNTS=false`, weak secret rejection, no wildcard credentialed CORS, valid HTTPS origins, `MARKET_STORE_DRIVER=prisma`, `CACHE_DRIVER=redis`, `MARKET_WS_PUBLIC_MOCK=false`, strong `CREDENTIAL_ENCRYPTION_KEY`, `METARPC_DEMO_ONLY=true`, `METARPC_READ_ONLY=true`, `LIVE_TRADING_ENABLED=false`).
3. Configure explicit `TRUST_PROXY` (`app.set('trust proxy', ...)` — never blind `true`!), explicit `HTTP_JSON_LIMIT` (default `1mb`, preserving journal CSV limit), and optional `SWAGGER_ENABLED` / header-token protection for staging docs in `main.ts`.
4. Document recommended topology (`app-staging.<owner-domain>`, `api-staging.<owner-domain>`, same-site HTTPS vs cross-site `SameSite=None; Secure` preview cookie limitations) in `Backend/docs/STAGING_INTEGRATION_GUIDE.md` — no hosting/domain chosen unapproved, no deployment.

## 7. Phase 7F & 7G — API / WebSocket Audit & Contracts

- Verify all error responses (`401`, `403`, `404`, `409`, `422`, `429`, `503`), request IDs, pagination envelopes, Decimal strings, UTC timestamps, and safety flags.
- Verify all 4 active Socket.IO namespaces (`/market`, `/signals`, `/account`, `/notifications`) including session/membership revocation, sequence gaps, and `market:candle-corrected`.
- Confirm zero TypeScript imports of legacy `Backend/api/src/websocket/private-namespaces.gateway.ts` (already verified: docs references only). **Propose** removal in a separate cleanup PR after owner approval — do **not** delete unapproved.
- Bump OpenAPI to **`v0.5.3`** (additive only), re-export `Frontend/openapi.v1.json`, update `Frontend/postman_collection.json`, and update the 6 `Frontend/FRONTEND_*.md` files + new backend guides:
  - `Backend/docs/ADMIN_API_INTEGRATION_GUIDE.md`
  - `Backend/docs/NEWS_ALERT_RULE_API_GUIDE.md`
  - `Backend/docs/DEVELOPMENT_ENVIRONMENT_GUIDE.md`
  - `Backend/docs/STAGING_INTEGRATION_GUIDE.md`
  - `Backend/docs/PHASE_7_BACKEND_SUPPORT_COMPLETION_REPORT.md`
- Notify Frontend Developer to refresh generated OpenAPI types (`api-schema.d.ts`) without overwriting manually maintained types.

## 8. Final Acceptance Matrix Labels (Post-Implementation)

Every capability in `PHASE_7_BACKEND_SUPPORT_COMPLETION_REPORT.md` will be classified strictly using:
`IMPLEMENTED` · `VERIFIED_LOCAL` · `VERIFIED_CI` · `READY_FOR_FRONTEND` · `FRONTEND_PENDING` · `MOCK_ONLY` · `BLOCKED_EXTERNAL` · `NOT_VERIFIED`.

Phase 7 will **not** be marked fully complete until the separate Frontend Developer completes browser integration and E2E acceptance.
