# Phase 3 Completion Report — Authentication, Authorization & IB Verification

**Date:** 2026-12-29  
**Repository:** `City-Trader/citytrader_tradingsystem` (local `origin`: `https://github.com/Sovannykhem/citytrader_tradingsystem.git`, redirects on GitHub)  
**Branch:** `feature/phase-3-auth-ib-verification` (branched from `develop` @ `577c429`)  
**OpenAPI Contract:** `docs/Frontend/openapi.v1.json` (`v0.2.0`, `32` paths — all `8` Phase 1–2 paths preserved verbatim)

---

## 1. Initial Repository State

- Clean working tree on `develop` (`577c429`), tracking `origin/develop`.
- Baseline verified before Phase 3 changes:
  - `@bui-help/trading-core` unit: `4/4` suites, `13/13` tests PASS
  - `@bui-help/api` unit: `3/3` suites, `9/9` tests PASS
  - `@bui-help/api` E2E: `1/1` suite, `4/4` tests PASS
- Existing local Node.js server (PID `18976`) was running on port `4000` (later verified and stopped cleanly during final Windows Prisma engine regeneration, then restarted and health-checked). Docker CLI v29.10.2 present, but `docker info` hung on daemon response, so live PostgreSQL 16, Redis 7, and Docker image verification ran in GitHub Actions CI.

## 2. Architecture Decisions

- Reused existing Prisma models (`User`, `Role`, `UserRole`, `RefreshSession`, `IBVerification`, `AuditLog`, `Notification`, `BrokerAccount`) and existing `IBVerificationProvider`, `WsAuthService`, `createCorsMatcher`, `GlobalExceptionFilter`, `ResponseEnvelopeInterceptor`, and `CACHE_EVENT_BUS`.
- Newly registered accounts start with `status = ACTIVE`, `emailVerifiedAt = null`, default role `USER`. `EmailVerifiedGuard` blocks IB submissions and member features until verified.
- Passwords hashed with **Argon2id** (`@node-rs/argon2@2.2.2`, `memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`) with timing-equalizing dummy verification for unknown login emails.
- Short-lived HS256 JWT access tokens (`JWT_ACCESS_TTL=15m`) carry minimal claims (`sub`, `sid`, `jti`, `roles`, `emailVerified`, `tv`, `iss`, `aud`). Live session & `tokenVersion` checks execute on every protected REST call and WebSocket handshake.
- Opaque 384-bit CSPRNG refresh tokens are HMAC-SHA256 hashed (`JWT_REFRESH_SECRET`) and stored in `RefreshSession`, delivered via `HttpOnly`, `SameSite`, `Secure` (staging/prod) cookie scoped to `/api/v1/auth`.
- Atomic conditional rotation detects reuse and concurrent refresh races, revoking the entire `familyId` on reuse (`REFRESH_TOKEN_REUSE_DETECTED`).
- Cookie-authenticated state-changing endpoints enforce `Origin`/`Referer` CSRF checks via `createCorsMatcher()`.
- Shared Redis-backed `SharedThrottlerStorage` (`CACHE_DRIVER=redis`) fails closed on Redis outage.
- Dual repository drivers preserved: `Prisma*Repository` (production default) and explicit dev/test-only `Memory*Repository` (forbidden in `NODE_ENV=production`).
- Safety restrictions unchanged: `MARKET_DATA_PROVIDER=MOCK`, `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `entitlements.tradeExecution=false`.

## 3. Files Created & Modified

- **Shared types:** `packages/shared-types/src/enums.ts`, `packages/shared-types/src/auth.ts`, `packages/shared-types/src/index.ts`
- **Database:** `packages/database/prisma/schema.prisma`, `packages/database/prisma/migrations/20261229000000_phase3_auth_ib/migration.sql`
- **API Core & Security:**
  - `apps/api/src/config/env.validation.ts`, `app-config.service.ts`, `swagger.config.ts`
  - `apps/api/src/common/throttler/redis-throttler.storage.ts`
  - `apps/api/src/redis/event-bus.interface.ts`, `redis-bus.service.ts`, `memory-bus.service.ts`
  - `apps/api/src/audit/` (`audit-repository.interface.ts`, `prisma-audit.repository.ts`, `memory-audit.repository.ts`, `audit.service.ts`, `audit.module.ts`, `audit-redaction.spec.ts`)
  - `apps/api/src/email/` (`email-provider.interface.ts`, `email-providers.ts`, `email.service.ts`, `email.module.ts`)
  - `apps/api/src/permissions/` (`permissions.constants.ts`, `permissions.service.ts`, `entitlements.service.ts`, `permissions.module.ts`, `permissions.spec.ts`)
  - `apps/api/src/users/` (`identity-repository.interface.ts`, `prisma-identity.repository.ts`, `memory-identity.repository.ts`, `dto/update-profile.dto.ts`, `users.service.ts`, `users.controller.ts`, `users.module.ts`)
  - `apps/api/src/auth/` (`crypto.util.ts`, `decorators/auth.decorators.ts`, `dto/auth.dto.ts`, `guards/auth.guards.ts`, `guards/market-access.guard.ts`, `guards/market-access.guard.spec.ts`, `services/password.service.ts`, `services/token.service.ts`, `services/csrf-origin.service.ts`, `services/auth.service.ts`, `controllers/auth.controller.ts`, `auth.module.ts`)
  - `apps/api/src/broker/providers/ib-verification.providers.ts`, `broker.module.ts`
  - `apps/api/src/ib-verification/` (`ib-verification-repository.interface.ts`, `prisma-ib-verification.repository.ts`, `memory-ib-verification.repository.ts`, `dto/ib-verification.dto.ts`, `ib-verification.service.ts`, `ib-verification.controller.ts`, `ib-verification.module.ts`)
  - `apps/api/src/admin/` (`dto/admin-query.dto.ts`, `admin.controller.ts`, `admin.module.ts`)
  - `apps/api/src/symbols/symbols.controller.ts`, `apps/api/src/market-data/market-data.controller.ts`
  - `apps/api/src/websocket/ws-auth.service.ts`, `market.gateway.ts`, `private-namespaces.gateway.ts`
  - `apps/api/src/app.module.ts`, `apps/api/src/main.ts`, `apps/api/src/scripts/export-openapi.ts`
- **Tests:** `apps/api/test/setup-e2e.js`, `app.e2e-spec.ts`, `phase3-auth-ib.e2e-spec.ts`, `phase3-ib.e2e-spec.ts`, unit specs listed above.
- **Env, CI & Docs (3-folder layout):** `.env.example`, `.env.staging.example`, `.env.production.example`, `.github/workflows/ci.yml`, `.github/CODEOWNERS`, `.github/pull_request_template.md`, `README.md`, `docs/README.md`, `docs/Frontend/` (`FRONTEND_INTEGRATION.md`, `openapi.v1.json`, `postman_collection.json`), `docs/Backend/` (`API_CONTRACT.md`, `ARCHITECTURE.md`, `BROKER_INTEGRATION.md`, `SECURITY.md`, `WEBSOCKET_PROTOCOL.md`, `deployment/`, `phases/`), `docs/database/DATABASE_SCHEMA.md`.

## 4. Database Schema Changes

Additive, non-destructive migration `20261229000000_phase3_auth_ib/migration.sql`:

- Added `IBVerificationMethod.MOCK_PROVIDER` enum value.
- Added `ib_verifications.evidence_reference` (`VARCHAR(255)`) and `ib_verifications.revocation_reason` (`TEXT`).
- Created `email_verification_challenges`, `password_reset_challenges`, and `ib_verification_reviews` tables with foreign keys and indexes.
- Added PostgreSQL partial unique indexes for database-level concurrency safety:
  - `ib_verifications_user_pending_unique` (`user_id` WHERE `status = 'PENDING'`)
  - `ib_verifications_account_verified_unique` (`mt5_account_id`, `broker_server_name` WHERE `status = 'VERIFIED'`)

## 5. Migration Results

- `prisma validate`: **PASS** (local & CI)
- `prisma migrate diff`: **PASS** (clean additive DDL written without BOM; partial unique indexes fail loudly on conflicting rows rather than deleting data)
- `prisma generate` (Windows host): **PASS** (stopped verified dev server PID `18976`, regenerated Prisma Client and `query_engine-windows.dll.node` cleanly, then restarted dev server and verified `GET /api/v1/health` → `200 ok`, `GET /api/v1/ready` → `200 ready`)
- Live PostgreSQL 16 `prisma migrate deploy` + safe dev seed (GitHub Actions CI run `52450432201`, `postgres:16-alpine`): **PASS** — `20261229000000_phase3_auth_ib/migration.sql` applied cleanly (`All migrations have been successfully applied.`), seed output: `[seed] Safe development seed completed (roles, MOCK-DEMO-01, XAUUSD mock spec, safe settings).`

## 6. Implemented API Endpoints (32 OpenAPI paths, v0.2.0)

- **Auth (11):** `POST /auth/register`, `POST /auth/email/verify`, `POST /auth/email/resend`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all`, `GET /auth/me`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `POST /auth/change-password`.
- **Users (4 operations / 3 paths):** `GET /users/me`, `PATCH /users/me`, `GET /users/me/sessions`, `DELETE /users/me/sessions/:id`.
- **IB Verification (3):** `POST /ib/verify`, `GET /ib/status`, `GET /ib/history`.
- **Admin (7):** `GET /admin/ib-verifications`, `GET /admin/ib-verifications/:id`, `POST /admin/ib-verifications/:id/approve`, `POST /admin/ib-verifications/:id/reject`, `POST /admin/ib-verifications/:id/revoke`, `GET /admin/users`, `GET /admin/audit-logs`.
- **Preserved Phase 1–2 (8):** `GET /health`, `GET /ready`, `GET /metrics`, `GET /symbols`, `GET /symbols/:symbol`, `GET /candles`, `GET /quotes`, `GET /market/status`. *(32 OpenAPI paths / 33 operations total under `/api/v1`)*

## 7. Authentication & Session Workflow

Register (`USER`, unverified) → single-use hashed email verification token → Login (Argon2id + HS256 access token + HttpOnly refresh cookie) → Refresh (atomic conditional rotation + family revocation on reuse) → Logout / Logout-All / Password Reset / Password Change (revokes sessions + bumps `tokenVersion` + publishes `auth:session-events` disconnecting live WebSockets).

## 8. IB Verification Workflow

- State machine: `PENDING → VERIFIED`, `PENDING → REJECTED`, `VERIFIED → REVOKED`.
- Providers: `ManualIBVerificationProvider` (default), `LirunexIBVerificationProvider` (`PROVIDER_NOT_CONFIGURED` boundary), `MockIBVerificationProvider` (dev/test only, forbidden in production).
- MT5 trading passwords are never requested and rejected by `forbidNonWhitelisted`.
- Atomic transactions update status, write immutable `IBVerificationReview`, assign/remove `IB_VERIFIED_MEMBER`, create in-app `Notification`, emit `auth:session-events`, send email, and record `AuditLog`.

## 9. Role & Permission Matrix

| Role | Permissions | `tradeExecution` |
| --- | --- | --- |
| `USER` | `market:basic:read`, `ib:submit`, `ib:read:own` | `false` |
| `IB_VERIFIED_MEMBER` | `market:basic:read`, `market:member:read`, `ib:submit`, `ib:read:own` | `false` |
| `ADMIN` | `market:basic:read`, `market:member:read`, `ib:read:own`, `ib:review`, `users:read`, `audit:read` | `false` |
| `SUPER_ADMIN` | All above + `users:manage`, `roles:manage` | `false` |

## 10. WebSocket Authentication Behavior

- `/market`: supports JWT (`auth: { token }` or `Authorization: Bearer`); allows anonymous ONLY when `NODE_ENV !== 'production'`, `MARKET_DATA_PROVIDER=MOCK`, `MARKET_WS_PUBLIC_MOCK=true`, and `MARKET_ACCESS_POLICY=PUBLIC_MOCK`.
- `/account`, `/signals`, `/notifications`: mandatory HS256 JWT + live active session + `User.status === 'ACTIVE'` + `tokenVersion` check at handshake middleware. Rejections deliver `connect_error` with `err.data.code` (`UNAUTHORIZED`, `SESSION_REVOKED`, `ACCOUNT_DISABLED`, `EMAIL_VERIFICATION_REQUIRED`, `IB_VERIFICATION_REQUIRED`).
- Active sessions revoked via logout/reset/change-password/IB revocation (under `IB_VERIFIED` policy) are immediately disconnected over Pub/Sub.
- `/account` (`Phase 5`), `/signals` (`Phase 4`), and `/notifications` (`Phase 6`) continue reporting `active: false`.

## 11. Security Controls

Argon2id, strict HS256 JWT verification (`iss`/`aud`/`sub`/`sid`/`jti`/`tv`), live DB session validation, HMAC-SHA256 hashed refresh/email/reset tokens, refresh rotation & family reuse revocation, Origin/Referer CSRF defense, strict CORS allowlist + anchored preview regex, fail-closed Redis-backed throttling, DTO allowlists preventing mass assignment (`@IsUUID('4')` enforced on `ListAdminAuditLogsQueryDto.actorUserId`/`targetUserId`), generic error messages reducing enumeration, recursive audit/log secret redaction, production env guardrails refusing insecure dev/mock settings. Test-suite Redis throttle cleanup lives strictly inside `apps/api/test/*.e2e-spec.ts` (never in `src/`), is guarded by `process.env.NODE_ENV === 'test' && bus.mode === 'redis'`, and targets only the exact `throttle:*` key prefix.

## 12–15. Test, Build, CI & Security Results (Verified Outputs)

**GitHub Actions PR #8 CI Summary:**

- Run `52449732400` (`7cc2d37`): 3/4 PASS (`phase3-auth-ib` & `phase3-ib` passed on live PG 16 + Redis 7); `app.e2e-spec.ts` hit `429` due to shared Redis `10/min` login throttle bleed from the preceding suite. Fixed in `b86d9d4` by isolating test throttle keys in `beforeAll` (no production rate limits altered).
- Run `52450432201` (`b86d9d4`): **4/4 jobs PASS** (`13/13` suites, **`38/38` tests passed, `0` failed**):
  - `Lint, Typecheck, Prisma, Unit Tests & Build` — **PASS** (`1m6s`; OpenAPI artifact `openapi-contract-v1`, ID `18115596399`)
  - `Dependency Audit & Secret Scanning` — **PASS** (`49s`; `pnpm audit` 0 high/critical, Trivy 0 CRITICAL/HIGH vulnerabilities, clean secret/misconfig scan)
  - `Integration Tests (PostgreSQL + Redis)` — **PASS** (`1m27s`; real `postgres:16-alpine` + `redis:7-alpine`, `WS_ENABLE_REDIS_ADAPTER=true`, `MARKET_STORE_DRIVER=prisma`, `CACHE_DRIVER=redis`, `EMAIL_PROVIDER=TEST`, `IB_VERIFICATION_PROVIDER=MANUAL`)
  - `Production Docker Image Build` — **PASS** (`1m52s`; build only, no push)

| Check | Result | Details |
| --- | --- | --- |
| `pnpm db:validate` & `pnpm db:generate` | **PASS** | Validated & generated cleanly on Windows host and Linux CI |
| `pnpm --filter @bui-help/shared-types build` & `api build` | **PASS** | Clean TS strict & NestJS builds |
| `pnpm typecheck` | **PASS** | `tsc --noEmit` across all workspaces |
| `pnpm lint` | **PASS** | 0 errors, 0 warnings |
| `pnpm audit --prod --audit-level=high` | **PASS** | `No known vulnerabilities found` (local & CI) |
| Trivy filesystem vulnerability & secret scan (`CRITICAL,HIGH`) | **PASS** | `0` vulnerabilities on `pnpm-lock.yaml`, clean secret/misconfig scan (CI run `52450432201`) |
| `pnpm openapi:export` | **PASS** | `docs/Frontend/openapi.v1.json` v`0.2.0`, `32` paths / `33` operations |
| Unit tests (`trading-core`) | **PASS** | `4/4` suites, `13/13` tests (`candle-aggregator`, `tick-normalizer`, `trading-session`, `mock-feed`) |
| Unit tests (`api`) | **PASS** | `6/6` suites, `16/16` tests (`cors`, `env.validation`, `audit-redaction`, `permissions`, `market-data`, `market-access.guard`) |
| E2E tests (`api`, live PostgreSQL 16 + Redis 7 in CI) | **PASS** | `3/3` suites, `9/9` tests (`phase3-auth-ib.e2e-spec.ts`, `app.e2e-spec.ts`, `phase3-ib.e2e-spec.ts`) |
| **Combined Verified Total (Run `52450432201`)** | **PASS** | **`13/13` suites, `38/38` tests passed, `0` failed** |
| Redis 7 live integration (CI run `52450432201`) | **PASS** | Redis throttling, Socket.IO Redis adapter, and `auth:session-events` Pub/Sub revocation verified against `redis:7-alpine` |
| Docker production image build (CI run `52450432201`) | **PASS** | `1m52s`, build-only (no push). Local Docker daemon hung on host. |

## 16. Git Branch Status

- Branch: `feature/phase-3-auth-ib-verification` (PR [#8](https://github.com/City-Trader/citytrader_tradingsystem/pull/8) targeting `develop`, approved for merge once final CI passes on updated report/docs commit).
- Safety flags unchanged: `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`. Not merged into `main`; not deployed to production.

## 17. Frontend Integration Instructions

See updated [FRONTEND_INTEGRATION.md](../../Frontend/FRONTEND_INTEGRATION.md), [API_CONTRACT.md](../API_CONTRACT.md), [WEBSOCKET_PROTOCOL.md](../WEBSOCKET_PROTOCOL.md), [openapi.v1.json](../../Frontend/openapi.v1.json), and [postman_collection.json](../../Frontend/postman_collection.json). Generate TS types in `bui-help-frontend` via:

```bash
npx openapi-typescript openapi.v1.json -o src/types/api.d.ts
```

## 18–19. Feature Status Matrix & Blockers

| Feature | Status | Notes |
| --- | --- | --- |
| Auth (register, login, logout, logout-all, me, JWT) | **TESTED** | Verified in unit + live PG 16 / Redis 7 E2E (CI run `52450432201`) |
| Refresh token rotation, reuse detection, concurrency safety | **TESTED** | Verified in live PG 16 / Redis 7 E2E (CI run `52450432201`) |
| Email verification & password reset/change | **TESTED** | Verified via `TestEmailProvider`; `SMTP` transport implemented, awaiting credentials |
| RBAC, Permissions, Entitlements, User Profile & Sessions | **TESTED** | Verified in unit + live PG 16 / Redis 7 E2E |
| IB verification (manual workflow, state machine, conflicts, admin review, revocation) | **TESTED** | Verified in live PG 16 / Redis 7 E2E with partial unique indexes |
| Audit logging & recursive redaction | **TESTED** | Verified in unit + live PG 16 / Redis 7 E2E (`@IsUUID('4')` on audit filter IDs) |
| Market API/WS auth integration & live revocation disconnect | **TESTED** | Verified in unit + live Redis 7 Pub/Sub E2E |
| Phase 1–2 Market Chart MVP & Mock feed | **MOCK_ONLY** / **TESTED** | Regression E2E PASS; `MOCK` data strictly labeled |
| Official Lirunex Partner API / auto IB verification | **BLOCKED** | Awaiting official API docs & authorization (`PROVIDER_NOT_CONFIGURED`) |
| Production SMTP transactional email delivery | **BLOCKED** | Awaiting SMTP provider host/credentials |
| Phase 4–6 (Signal Engine, Risk Calc, MT5 Trading, News, Telegram, Journal) | **NOT_IMPLEMENTED** | Phase 4 planning starts on `feature/phase-4-signal-risk-engine` after PR #8 merge |

## 20. Phase 4 Readiness

Phase 3 is verified end-to-end (4/4 CI jobs PASS, 38/38 tests PASS, live PostgreSQL 16 + Redis 7 + Docker image build PASS) and approved to merge into `develop`. Before implementing live Strategy/Risk execution in Phase 4:

1. Obtain owner-supplied exact trading strategy rules (do **not** invent or enable Buy/Sell strategy rules without explicit approval).
2. Confirm broker-specific symbol specifications (`tickSize`, `tickValue`, `contractSize`, `USC` cent-account conventions, commissions, leverage) before marking Risk Calculator outputs as broker-verified.
3. Keep `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, and `tradeExecution=false`.
