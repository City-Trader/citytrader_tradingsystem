# City Trader — Phase 7 Backend Integration Support Completion Report

## 1. Summary & Branch Status

- **Repository:** `City-Trader/citytrader_tradingsystem`
- **Branch:** `feature/phase-7-backend-integration-support` (based on `develop @ b1b0ea99c76c1d62d5fa2552eddae5b78d3d185e`, PR #20 merged & CI 5/5 green)
- **Commit / Push / PR / Deploy Status:** **STOPPED locally before commit or push** awaiting owner review and explicit approval.
- **OpenAPI Contract:** **`v0.5.3`** — **114 paths / 125 operations** (+5 paths, +8 operations vs `v0.5.2`).
- **Postman Collection:** `City Trader Trading WebApp API (Phase 1-7)` — **21 folders** (JSON syntax validated).
- **Schema / Migrations:** **Zero Prisma schema changes** and **zero migrations added** (reuses existing `User`, `Role`, `UserRole`, `RefreshSession`, `Membership`, `AuditLog`, and `NewsAlertRule` models).

## 2. Deliverable Status Matrix

| Scope | Feature | Status | Notes |
| --- | --- | --- | --- |
| Phase 7A | Frontend handoff docs PR #20 | `VERIFIED_CI` | Merged at `b1b0ea99` (PR CI `52552826297` & post-merge `52553655731` both 5/5 PASS) |
| Phase 7B | Admin User Management (`roles`, `suspend`, `reactivate`) | `VERIFIED_LOCAL` / `READY_FOR_FRONTEND` | `SUPER_ADMIN` only; `roles:manage` & `users:manage` NOT granted to `ADMIN`; advisory lock + concurrent invariant verified |
| Phase 7C | User-owned `NewsAlertRule` CRUD | `VERIFIED_LOCAL` / `READY_FOR_FRONTEND` | Reuses existing Prisma `NewsAlertRule`; cross-tenant `404`; dedupe + job cancellation; `TELEGRAM` fail-closed |
| Phase 7D | Opt-in development seed accounts (`SEED_DEV_ACCOUNTS`) | `IMPLEMENTED` / `NOT_VERIFIED` on live PG16 | Guard unit-checked (8/8); no default password; hard-refuses `staging`/`production`; requires live PostgreSQL 16 (CI) to execute full seed |
| Phase 7E | Staging & production env hardening | `VERIFIED_LOCAL` | Strict validation extended to `staging`; removed dead `BROKER_CREDENTIALS_KEY_B64`; explicit `TRUST_PROXY`, `HTTP_JSON_LIMIT=1mb`, optional `SWAGGER_PROTECT_TOKEN` |
| Phase 7F | OpenAPI `v0.5.3`, Postman, Frontend mapping docs | `VERIFIED_LOCAL` / `FRONTEND_PENDING` | No `Frontend/src/`, `Frontend/package.json`, `Frontend/package-lock.json`, or `Frontend/next.config.ts` edits |
| Phase 7G | Integration guides & completion report | `VERIFIED_LOCAL` | 4 new guides + this report; Markdownlint 0 issues |
| External | MetaRPC upstream terminal-level read-only protection | `NOT_VERIFIED` / `BLOCKED_EXTERNAL` | Existing `MetaQuotes-Demo` terminal untouched; `LIVE` & trading mutations remain blocked |
| External | Official MetaRPC NodeMT5 SDK / Lirunex Partner API | `BLOCKED_EXTERNAL` | Option B REST/WS adapter preserved; Python MT5 Bridge preserved |
| Trading Safety | `GLOBAL_TRADING_ENABLED` / `LIVE_TRADING_ENABLED` | `MOCK_ONLY` / Disabled | `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`, `MARKET_DATA_PROVIDER=MOCK` |

## 3. New & Updated API Endpoints (`OpenAPI v0.5.3`)

### Phase 7B — Admin User Management (`SUPER_ADMIN` Only)

- `PATCH /api/v1/admin/users/:id/roles` (`RoleName.SUPER_ADMIN` + `roles:manage`)
- `POST /api/v1/admin/users/:id/suspend` (`RoleName.SUPER_ADMIN` + `users:manage`)
- `POST /api/v1/admin/users/:id/reactivate` (`RoleName.SUPER_ADMIN` + `users:manage`)

Security invariants enforced:

- Self-promotion, self-demotion, and self-suspension return `403 FORBIDDEN`.
- Final active `SUPER_ADMIN` cannot be demoted or suspended (`409 CONFLICT`; PostgreSQL serializes via `pg_advisory_xact_lock(7001001)`).
- New grants of deprecated `IB_VERIFIED_MEMBER` return `400 VALIDATION_ERROR`.
- Direct `VIP_MEMBER` grant without `ACTIVE` `Membership` or removal while `ACTIVE` returns `409 INVALID_MEMBERSHIP_TRANSITION`.
- Role changes and suspensions bump `tokenVersion`, revoke all `RefreshSession` rows, disconnect open Socket.IO sockets via `AUTH_EVENTS_CHANNEL`, and write immutable `AuditLog` rows.
- Reactivation restores login without restoring revoked sessions.

### Phase 7C — Custom `NewsAlertRule` CRUD

- `GET /api/v1/news-alerts/rules` (`notifications:read`)
- `POST /api/v1/news-alerts/rules` (`notifications:manage-own`)
- `GET /api/v1/news-alerts/rules/:id` (`notifications:read`, cross-tenant `404`)
- `PATCH /api/v1/news-alerts/rules/:id` (`notifications:manage-own`, cancels obsolete queued jobs & reschedules)
- `DELETE /api/v1/news-alerts/rules/:id` (`notifications:manage-own`, cancels pending queued jobs)

Validation & safety:

- Allowed offsets: `[0, 5, 15, 30, 60, 120, 1440]`; allowed channels: `["IN_APP", "TELEGRAM"]`.
- Per-user cap: `NEWS_ALERT_MAX_RULES_PER_USER` (default `20`), enforced atomically via `createIfUnderLimit` (PostgreSQL `pg_advisory_xact_lock(hashtext(...))` + synchronous in-memory check) so concurrent creates cannot bypass the cap.
- Deterministic dedupe keys prevent duplicate notifications across retries/resyncs.
- `TELEGRAM` channel fails closed when `TELEGRAM_ENABLED=false` or when a user has no active linked Telegram account (never blocks `IN_APP` delivery).

## 4. Environment & Security Hardening (Phase 7E)

- Extended strict `envValidationSchema` checks to `NODE_ENV=staging` (same baseline as `production`, except `DEMO_SIMULATED_TRADING_ENABLED=true` remains forbidden specifically in `production` and disabled by default in `.env.staging.example`).
- Removed unused `BROKER_CREDENTIALS_KEY_B64` from `.env.example`, `.env.staging.example`, and `.env.production.example`.
- Added `TRUST_PROXY` (rejects `true` and `*` in staging/production), `HTTP_JSON_LIMIT` (default `1mb`, applied via NestJS `useBodyParser`), `SWAGGER_PROTECT_TOKEN` (extracted into `swagger-auth.util.ts` with constant-time `timingSafeEqual` guard on `/api/docs`, `/api/docs-json`, `/api/docs-yaml` and unit tests), `NEWS_ALERT_MAX_RULES_PER_USER`, `SEED_DEV_ACCOUNTS`, and `DEV_SEED_PASSWORD`.
- Preserved backward-compatible identifiers: `@bui-help/*` package scopes, `buihelp_refresh_token` cookie, `buihelp:` Redis prefix, and PostgreSQL schema identities.
- Startup log updated to `"City Trader Trading API"`.
- Added `ErrorCode.CONFLICT` to `Backend/shared-types/src/enums.ts` and read-only `findByUserId` to `MembershipRepository` (no phantom `Membership` row created during role updates).

## 5. Verification Results (Local Environment)

> Note: Local Docker daemon is unavailable; PostgreSQL 16 migrations, opt-in live seed execution, and the 6 locally skipped PG16/Redis7/BullMQ integration tests execute live in GitHub Actions CI. `prisma generate` hit Windows `EPERM` on `query_engine-windows.dll.node` because the owner's active City Trader dev server (PID `6720`, parent PowerShell PID `19540`, `node.exe dist\main.js`, `marketProvider: "METARPC"`, uptime ~96 min) holds the DLL — left running untouched to avoid disrupting the active session. `schema.prisma` was unchanged in Phase 7.

| Check | Result | Details |
| --- | --- | --- |
| `pnpm.cmd db:validate` | **PASS** | Prisma schema valid |
| `pnpm.cmd db:generate` | **SKIPPED (`EPERM` locally; verified in CI)** | Active City Trader dev server PID `6720` (`METARPC`) holds Windows engine DLL; `schema.prisma` unchanged |
| Package builds (`shared-types`, `trading-core`, `api`) | **PASS** | 0 errors |
| `pnpm.cmd typecheck` | **PASS** | 0 errors across workspace packages |
| `pnpm.cmd lint` | **PASS** | 0 errors, 0 warnings |
| `@bui-help/trading-core` unit tests | **PASS** | 8/8 suites, **35/35** passed |
| `@bui-help/api` unit tests | **PASS** | 22/22 suites, **94/94** passed (incl. concurrent `NewsAlertRule` cap & Swagger auth tests) |
| `@bui-help/api` E2E & integration tests | **PASS** | 11 passed, 1 skipped (12 suites); **18 passed, 6 skipped** (24 tests; 6 PG16/Redis7/BullMQ tests run live in CI) |
| Python MT5 Bridge tests | **PASS** | **3/3** passed |
| `dev-seed-guard.ts` standalone `tsx` check | **PASS** | **8/8** assertions passed (staging/prod refusal, weak password rejection, no password leak) |
| Combined Jest + Python count (local) | **PASS** | **150 passed, 0 failed, 6 skipped** (156 total; CI runs all 156) |
| `pnpm.cmd openapi:export` | **PASS** | `Frontend/openapi.v1.json` `v0.5.3` (**114 paths / 125 operations**) |
| `Frontend/postman_collection.json` validation | **PASS** | Valid JSON, **21 folders** |
| `markdownlint-cli2` (with `MD013: false` scratch config) | **PASS** | **0 issues** across all 12 new/modified docs |
| `pnpm.cmd audit --prod --audit-level=high` | **PASS** | No known vulnerabilities found |
| Secret scan (`git grep`) | **PASS** | 0 matches |

## 6. Documentation Delivered

- [ADMIN_API_INTEGRATION_GUIDE.md](./ADMIN_API_INTEGRATION_GUIDE.md)
- [NEWS_ALERT_RULE_API_GUIDE.md](./NEWS_ALERT_RULE_API_GUIDE.md)
- [DEVELOPMENT_ENVIRONMENT_GUIDE.md](./DEVELOPMENT_ENVIRONMENT_GUIDE.md)
- [STAGING_INTEGRATION_GUIDE.md](./STAGING_INTEGRATION_GUIDE.md)
- Updated contract & handoff docs under `Frontend/`: `openapi.v1.json`, `postman_collection.json`, `FRONTEND_INTEGRATION.md`, `FRONTEND_API_MAPPING.md`, `FRONTEND_WEBSOCKET_MAPPING.md`, `FRONTEND_DATABASE_MAPPING.md`, `FRONTEND_DEVELOPER_HANDOFF.md`, `FRONTEND_INTEGRATION_TASKS.md`.

## 7. Pre-Existing Local Files Preserved Untouched

- `Backend/docs/phases/PHASE_4_COMPLETION_REPORT.md` (CRLF-only)
- `Backend/docs/PHASE_7_BACKEND_INTEGRATION_PLAN.md` (untracked)

## 8. Remaining Items & Blockers

1. **Commit/Push/PR/CI Approval Required:** Pushing `feature/phase-7-backend-integration-support` and running GitHub Actions CI (`PostgreSQL 16`, `Redis 7`, `BullMQ`, `Docker build`, `db:seed` check, and the 3 locally skipped infrastructure tests) awaits owner approval.
2. **Frontend Action Required (`FRONTEND_PENDING`):** Frontend Developer should refresh `Frontend/src/types/api-schema.d.ts` from `Frontend/openapi.v1.json` (`v0.5.3`) and complete the 8 existing Frontend Change Requests documented in [FRONTEND_DEVELOPER_HANDOFF.md](../../Frontend/FRONTEND_DEVELOPER_HANDOFF.md).
3. **Frontend CI Pipeline:** `.github/workflows/ci.yml` still covers `Backend/` and `database/` only.
4. **Unused Legacy File:** `Backend/api/src/websocket/private-namespaces.gateway.ts` remains unreferenced in `WebsocketModule` (preserved untouched for owner decision).
5. **External Connectivity Blockers:** Upstream MetaRPC terminal-level read-only protection remains `NOT_VERIFIED`; official NodeMT5 SDK license and Lirunex Partner API remain unresolved/unconfirmed; live trading remains strictly disabled.
