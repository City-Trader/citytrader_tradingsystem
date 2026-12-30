# 06 — Security Implementation

```mermaid
flowchart LR
  EA["MT5 EA"] -->|"X-EA-Token + Timestamp + Nonce + HMAC-SHA256"| TLS["HTTPS Enforced (prod/staging)"]
  TLS --> GUARD["EaAuthGuard\n1. Token SHA-256 lookup\n2. Expiry + revocation check\n3. Decrypt signingSecret (AES-256-GCM)\n4. Constant-time HMAC compare\n5. Single-use nonce replay guard"]
  GUARD --> MODE["DEMO Verification Gate\nREAL / CONTEST / UNKNOWN => 403 + revoke"]
```

- **Log Redaction (`Backend/api/src/common/logging/log-redaction.ts`):** Centralized `PINO_REDACT_PATHS` shared by `app.module.ts` and unit tests (`audit-redaction.spec.ts`), redacting `mrpcApiKey`, `investorPassword`, `masterPassword`, `mt5Password`, `credentialSecret`, `eaToken`, `eaEnrollmentToken`, `eaSigningSecret`, `signingSecret`, `authorization`, `accessToken`, `refreshToken`, `x-ea-signature`, `x-ea-token`, `x-bridge-signature`.
- **Enrollment & Token Hygiene:** Enrollment tokens are single-use (`consumeEnrollmentAtomic`), hashed via SHA-256, expire in `EA_ENROLLMENT_TTL_MIN` (default `15m`). Issued EA tokens are stored hashed (`token_hash`). HMAC signing secrets are stored encrypted via existing `CredentialVaultService` (AES-256-GCM).
- **Replay & Tampering Protection:** Canonical string `${timestamp}:${nonce}:${METHOD}:${path}:${sha256(rawBody)}` verified via `crypto.timingSafeEqual` (`ea-crypto.util.ts`) + raw request body capture hook in `Backend/api/src/main.ts` + durable `ea_nonce_receipts` table.
- **RBAC Separation:** Standard `USER` receives `ea:connect:own`, `ea:disconnect:own`, `trading:risk:manage:own` — **never** `trading:execute:ea-demo`. Execution requires explicit `trading:execute:ea-demo` permission **plus** per-account `demoExecutionAuthorized=true` **plus** `EA_DEMO_TRADING_ENABLED=true`.
- **Live Protection:** `GLOBAL_TRADING_ENABLED=false` and `LIVE_TRADING_ENABLED=false` remain untouched. `EA_DEMO_ONLY=true` is pinned via `Joi.valid(true).default(true)`. Real/Contest/Unknown accounts are rejected at enrollment, revoked immediately on heartbeat downgrade, and blocked before `OrderSend()` inside MQL5.
