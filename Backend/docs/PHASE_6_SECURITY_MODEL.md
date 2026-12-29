# Phase 6 Security Model

## Authentication, RBAC & Isolation

- Reuses Phase 3 JWT + live DB session + `tokenVersion` verification on REST and `/notifications` WS.
- Target role hierarchy (IB verification removed): `USER`, `VIP_MEMBER`, `ADMIN`, `SUPER_ADMIN` (legacy `IB_VERIFIED_MEMBER` kept only for historical DB compatibility and NOT auto-promoted to `VIP_MEMBER`).
- Standard verified-email `USER` accesses charts, key levels, indicators, risk calculator, economic calendar, news alerts, journal, analytics, and account sync; `VIP_MEMBER` (independent of IB/broker) adds premium custom signals and VIP Telegram eligibility.
- All security controls remain intact: authentication, email verification, session revocation, account ownership checks, IDOR `404` protection, credential encryption, emergency kill-switch, and demo-only restrictions.
- New permissions added centrally in `Backend/api/src/permissions/permissions.constants.ts`:
  - `calendar:read`, `calendar:admin`
  - `notifications:read`, `notifications:manage-own`
  - `telegram:link`
  - `membership:read-own`, `membership:admin`
  - `journal:read-own`, `journal:write-own`
  - `analytics:read-own`
  - `jobs:admin`
- User ownership enforced on every notification, journal entry, import job, analytics query, and account link (`404` on cross-tenant lookups).

## External Integration & Input Security

- **SSRF prevention:** Trading Economics base URL is hardcoded to `https://api.tradingeconomics.com`; user-supplied callback URLs are never accepted.
- **Webhook authenticity:** `X-Telegram-Bot-Api-Secret-Token` checked via `crypto.timingSafeEqual`; missing/invalid header returns `401`.
- **Replay protection:** Telegram `update_id` stored in `telegram_update_receipts`; link challenges store SHA-256 hashes only and are consumed atomically once.
- **CSV injection protection:** Export cells neutralized via `sanitizeCsvCell` (CWE-1236).
- **Secret redaction:** Pino redacts `telegramBotToken`, `telegramWebhookSecret`, `tradingEconomicsApiKey`, `verificationCode`, `secretHash`, and `req.headers["x-telegram-bot-api-secret-token"]`.
- **Queue allowlist:** Admin retry/pause/resume endpoints accept only `PHASE6_QUEUE_NAMES`.
- **Trading safety:** `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `MARKET_DATA_PROVIDER=MOCK`, `tradeExecution=false`. Telegram trade commands (`/buy`, `/sell`, `/closeall`, `/trade`, `/autotrade`) are explicitly rejected.
