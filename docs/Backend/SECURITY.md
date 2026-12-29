# Security Architecture & Controls

## Security Posture (Phase 1–2 Baseline)

1. **HTTP Hardening**: `helmet` security headers, disabled `x-powered-by`, strict environment-driven CORS allowlist, JSON body size limits.
2. **Input Validation**: Global NestJS `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`) using `class-validator` / `class-transformer` on all REST DTOs and WebSocket payloads.
3. **Rate Limiting**: `@nestjs/throttler` applied globally with tighter per-route limits planned for authentication and trading routes (Phase 3 / Phase 5).
4. **Structured Logging & Redaction**: `pino` / `nestjs-pino` with automatic correlation ID (`x-request-id`) and redaction of `authorization`, `cookie`, `password`, `passwordHash`, `token`, `refreshToken`, `secret`, `apiKey`, `brokerPassword`, and `encryptedCredentials`.
5. **Production Config Guardrails**: Joi schema validation refuses startup in `NODE_ENV=production` if:
   - `MARKET_STORE_DRIVER=memory` or `CACHE_DRIVER=memory`
   - `MARKET_WS_PUBLIC_MOCK=true`
   - `JWT_ACCESS_SECRET` is missing, default, or shorter than 32 characters
   - `CORS_ORIGINS` contains `*`
   - `LIVE_TRADING_ENABLED=true` without explicit `LIVE_TRADING_ACK` confirmation phrase
6. **WebSocket Security**:
   - Dedicated namespaces: `/market`, `/account`, `/signals`, `/notifications`.
   - `/account`, `/signals`, and `/notifications` ALWAYS require a verified JWT bearer token on handshake (even in development).
   - `/market` supports verified JWT tokens; `MARKET_WS_PUBLIC_MOCK=true` is explicitly restricted to non-production local MVP development and forbidden in production.
   - Per-client subscription limits (`WS_MAX_SUBSCRIPTIONS_PER_CLIENT`) and payload validation prevent resource exhaustion.
   - Slow-client protection drops stale transient quote pushes rather than growing unbounded socket buffers; clients recover missed bars via `market:sync` / REST snapshot.
7. **Secrets & Credential Protection**:
   - Zero hardcoded API keys, passwords, or secrets in code or `.env.example`.
   - `.gitignore` excludes `.env`, `.env.local`, keys, certificates, and local dumps.
   - Phase 3: Argon2id password hashing, opaque SHA-256-hashed rotating refresh tokens with reuse-detection family revocation.
   - Phase 5: Broker credentials envelope-encrypted (`AES-256-GCM` with versioned key / KMS reference) and never logged or returned in API payloads.
8. **Authorization & Tenant Isolation**:
   - RBAC (`USER`, `IB_VERIFIED_MEMBER`, `ADMIN`, `SUPER_ADMIN`) decoupled from broker account permissions.
   - IB verification confirms membership only — never authorizes MT5 trade execution.
   - Every user-owned DB query scopes explicitly by `userId`. Automated cross-tenant isolation tests (User A vs User B) are mandatory in Phase 3/5.
9. **Trading Safety**:
   - `BrokerAccount.tradingEnabled` defaults to `false`.
   - Global & live trading kill-switches (`trading.global_enabled = false`, `trading.live_enabled = false`).
   - Bulk trade execution requires fresh state snapshot, expiring preview ID, explicit confirmation, idempotency key, per-ticket outcome tracking, and reconciliation — never blind retries.
10. **Transport & Proxy**:
    - TLS/HTTPS and WSS terminated at Nginx / cloud ingress in production.
    - HSTS, proxy headers, WebSocket upgrade handling, and rate limiting configured in `nginx/nginx.conf`.
11. **Database Safety & Recovery**:
    - Parameterized Prisma queries only (SQL injection prevention).
    - No destructive commands (`migrate reset`, `DROP`) on shared/production environments.
    - Backup/restore procedure documented in `docs/Backend/deployment/DEPLOYMENT.md`.
