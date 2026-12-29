# Phase 3 Implementation Plan — Authentication, Authorization & IB Verification

## 1. Baseline Audit Summary

- **Repository:** `City-Trader/citytrader_tradingsystem` (local remote `origin` still points to `Sovannykhem/citytrader_tradingsystem.git` which redirects on GitHub; not mutated here).
- **Starting Branch:** `develop` @ `577c429`, clean working tree.
- **New Working Branch:** `feature/phase-3-auth-ib-verification` (branched from `develop`).
- **Baseline Tests (Verified before changes):**
  - `@bui-help/trading-core` unit tests: 4/4 suites, 13/13 tests PASS.
  - `@bui-help/api` unit tests: 3/3 suites, 9/9 tests PASS.
  - `@bui-help/api` E2E tests: 1/1 suite, 4/4 tests PASS.
- **Reusable Existing Code:**
  - Prisma models: `User`, `Role`, `UserRole`, `RefreshSession`, `IBVerification`, `AuditLog`, `Notification`, `BrokerAccount`.
  - Broker interfaces: `IBVerificationProvider` (`apps/api/src/broker/interfaces/ib-verification-provider.interface.ts`) and `ManualIBVerificationProvider`.
  - WebSocket auth: `WsAuthService` (already mounted via handshake middleware in `MarketGateway` & `PrivateNamespacesGateway`).
  - Shared infrastructure: `AppConfigService`, `env.validation.ts`, `createCorsMatcher`, `GlobalExceptionFilter`, `ResponseEnvelopeInterceptor`, `RequestIdMiddleware`, `PrismaService`, `CACHE_EVENT_BUS` (`RedisBusService` / `MemoryBusService`).
  - Global `MARKET_STORE_DRIVER` (`prisma` default; `memory` forbidden in production) & `CACHE_DRIVER` (`redis` default; `memory` forbidden in production).
- **Gaps to Add (Minimal, Non-Destructive):**
  - Prisma models: `EmailVerificationChallenge`, `PasswordResetChallenge`, `IBVerificationReview`.
  - Prisma enum/columns: `IBVerificationMethod.MOCK_PROVIDER`, `IBVerification.revocationReason`, `IBVerification.evidenceReference`.
  - Partial unique indexes in migration SQL (one `PENDING` per user; one `VERIFIED` per `(mt5_account_id, broker_server_name)`).
  - Packages: `@node-rs/argon2` (Argon2id with prebuilt Node/musl binaries), `cookie-parser` (+ `@types`), `nodemailer` (+ `@types`).
  - Modules: `audit`, `email`, `permissions`, `roles`, `users`, `sessions`, `auth`, `ib-verification`, `admin`, `common/guards`, `common/decorators`, Redis-backed `ThrottlerStorage`.

## 2. Architecture Decisions

1. **Identity & Verification State:** Newly registered users receive `status = ACTIVE`, `emailVerifiedAt = null`, default role `USER`. They can log in to access `/auth/me`, `/users/me`, `/auth/email/verify`, and `/auth/email/resend`, while `EmailVerifiedGuard` blocks IB verification submission and member features until `emailVerifiedAt` is set.
2. **Passwords & Tokens:**
   - Passwords hashed with **Argon2id** (`@node-rs/argon2`, `memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`).
   - Access token: short-lived HS256 JWT (`JWT_ACCESS_TTL=15m`, `iss`, `aud`, `sub`, `sid`, `jti`, `roles`, `emailVerified`, `tv`). No email/sensitive info inside JWT.
   - Refresh token: 384-bit CSPRNG opaque token, HMAC-SHA256 hashed with `JWT_REFRESH_SECRET`, stored in `RefreshSession`, delivered in `HttpOnly`, `SameSite`, `Secure` (staging/prod) cookie scoped to `/api/v1/auth`.
   - Reuse detection: Atomic conditional rotation inside transaction. Presenting an already-rotated token (`revokeReason = 'ROTATED'`) revokes the entire `familyId` and emits `REFRESH_TOKEN_REUSE_DETECTED`.
3. **Cross-Origin Auth (Vercel + Separate API):**
   - Access token lives in frontend memory only; refresh token in `HttpOnly` cookie.
   - CSRF protection on cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`, `/auth/logout-all`) strictly validates `Origin`/`Referer` against `createCorsMatcher()` and rejects untrusted origins with `403 FORBIDDEN`.
   - Documents same-site custom domain (`app.example.com` + `api.example.com`) vs Vercel preview BFF guidance.
4. **IB Verification & Separation of Duties:**
   - Controlled state machine: `PENDING → VERIFIED`, `PENDING → REJECTED`, `VERIFIED → REVOKED`.
   - Supports `ManualIBVerificationProvider` (default in prod), `LirunexIBVerificationProvider` (boundary returning `PROVIDER_NOT_CONFIGURED`), and `MockIBVerificationProvider` (dev/test only; forbidden in prod).
   - Approval atomically updates `IBVerification`, adds `IBVerificationReview`, assigns `IB_VERIFIED_MEMBER` role, writes `AuditLog`, and creates an in-app `Notification` inside one DB transaction.
   - Revocation atomically removes `IB_VERIFIED_MEMBER` role and records evidence/reason.
   - IB verification **never** grants `ADMIN`, `SUPER_ADMIN`, or MT5 trade execution permissions.
5. **Market & WebSocket Auth Integration:**
   - `MARKET_ACCESS_POLICY`: `PUBLIC_MOCK` (only non-prod + `MOCK` + `MARKET_WS_PUBLIC_MOCK=true`), `AUTHENTICATED`, or `IB_VERIFIED`.
   - `WsAuthService` validates HS256 JWT (`issuer`, `audience`, `sub`, `sid`, `jti`), verifies the backing session is NOT revoked and `user.status === 'ACTIVE'` and `user.tokenVersion === payload.tv`, and supports revoking/disconnecting sockets when a user's session or role is revoked.
6. **Fail-Closed Shared Rate Limiting:**
   - Redis-backed `ThrottlerStorage` when `CACHE_DRIVER=redis` (strictly fails closed on auth/sensitive endpoints if Redis errors).
7. **Safety Switches Unchanged:**
   - `MARKET_DATA_PROVIDER=MOCK`, `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `entitlements.tradeExecution=false`.

## 3. Execution Order

1. Baseline audit & plan *(this document)*.
2. Extend Prisma schema + additive SQL migration + safe seed updates.
3. Config validation + new `ErrorCode` values in `@bui-help/shared-types`.
4. `audit`, `email` (`DEV`/`SMTP`/`TEST`), `permissions`, `roles`, `users`, `sessions`, Redis `ThrottlerStorage`.
5. `auth` (register, email verify/resend, login, refresh rotation, logout/logout-all, me, forgot/reset/change password, guards, decorators).
6. `ib-verification` (`MANUAL`/`LIRUNEX`/`MOCK` providers, submit/status/history, disputes), `admin` (list/get/approve/reject/revoke + users/audit logs), `EntitlementsService`.
7. Integrate `MarketDataController`, `SymbolsController`, `WsAuthService`, `MarketGateway` with session/revocation checks.
8. Unit, security, integration (PostgreSQL + Redis if Docker ready, plus CI), and E2E regression tests.
9. Export updated `docs/openapi.v1.json`, update `docs/postman_collection.json`, `API_CONTRACT.md`, `WEBSOCKET_PROTOCOL.md`, `FRONTEND_INTEGRATION.md`, and write `docs/PHASE_3_COMPLETION_REPORT.md`.
