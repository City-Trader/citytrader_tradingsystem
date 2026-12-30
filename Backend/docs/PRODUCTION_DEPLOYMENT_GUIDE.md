# City Trader — Production Deployment Guide

> **Release Status:** `PRE_RELEASE_PREPARATION` — **Do NOT merge `develop` → `main` or deploy publicly until the owner explicitly approves the release and confirms the remaining blockers in Section 10.**
>
> **Mandatory Safety Posture:**
> - `GLOBAL_TRADING_ENABLED=false`
> - `LIVE_TRADING_ENABLED=false`
> - `tradeExecution=false` (enforced server-side in entitlements)
> - `SEED_DEV_ACCOUNTS=false` (startup fails if `true` in `staging`/`production`)
> - `METARPC_ALLOW_TERMINAL_CREATION=false`
> - `METARPC_DELETE_ON_DISCONNECT=false`
> - Live real-money trading and unauthorized broker market-data redistribution remain **strictly prohibited**.

---

## 1. Architecture Overview

City Trader runs as a **split persistent-backend + edge-frontend architecture**:

| Component | Runtime / Host | Repository Path | Why |
| --- | --- | --- | --- |
| **Frontend WebApp** | Next.js `16.5.3` on **Vercel** (`Root Directory: Frontend`, Production Branch: `main`) | `Frontend/` | Static/SSR App Router UI (`npm ci && npm run build`) |
| **Backend API & Socket.IO** | NestJS `11` Docker production container on **persistent hosting** (Linux VPS + Docker + Nginx, Railway, or Render) | `Backend/api/Dockerfile` (`--target production`, `node Backend/api/dist/main.js`) | Long-lived Socket.IO namespaces (`/market`, `/account`, `/signals`, `/notifications`), stateful feeds, graceful shutdown |
| **Background Worker** | Separate container from the **same** production Docker image (`node Backend/api/dist/worker.js`) | `Backend/api/src/worker.ts` | BullMQ schedulers (`calendar-sync`, `news-alerts`, `vip-membership-reconcile`) with `WORKERS_EMBEDDED_ENABLED=false` on API |
| **Database** | **PostgreSQL 16** (managed or containerized, TLS `sslmode=require`, daily encrypted backups) | `database/prisma/` (`7` migrations) | Users, sessions, broker accounts, positions, signals, calendar, notifications, journal, analytics, audit logs |
| **Cache, Pub/Sub & Queue** | **Redis 7** (TLS `rediss://`, AOF persistence enabled) | Shared across API & Worker | Rate limiter, Socket.IO Redis adapter (`WS_ENABLE_REDIS_ADAPTER=true`), quote/candle cache, BullMQ, MetaRPC terminal lock |
| **Reverse Proxy / TLS** | **Nginx** (on VPS) or managed platform TLS/WSS ingress | `nginx/nginx.conf` | TLS 1.2+/HSTS, WebSocket upgrade on `/socket.io/`, internal-only `/api/v1/metrics` |

> **Never** deploy the NestJS API or BullMQ worker to serverless functions (e.g., Vercel Functions).

---

## 2. Exact Frontend Configuration (Vercel)

Verified directly from `Frontend/src/lib/env.ts` and `Frontend/package.json`:

### Vercel Project Settings
- **Repository:** `City-Trader/citytrader_tradingsystem`
- **Framework Preset:** Next.js
- **Root Directory:** `Frontend`
- **Install Command:** `npm ci`
- **Build Command:** `npm run build`
- **Production Branch:** `main`
- **Node.js Version:** `22.x`

### Required Public Environment Variables (NO secrets in Vercel!)

| Variable | Example Production Value | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `https://api.<your-domain>/api/v1` | **Must include `/api/v1`**, HTTPS only, NO trailing slash, **NEVER `localhost`** |
| `NEXT_PUBLIC_WS_URL` | `https://api.<your-domain>` | **Origin only — NO `/api/v1`**, HTTPS only, **NEVER `localhost`** |

> **Warning (`Frontend/src/lib/env.ts`):** If either variable is missing at build time, the client falls back to `http://localhost:4000`. Verify both variables are explicitly configured in **Vercel → Settings → Environment Variables** for **Production** (and separate staging origins for **Preview**) before triggering any release build.

> **Forbidden in Frontend:** Never place `DATABASE_URL`, `REDIS_URL`, `JWT_*_SECRET`, `SMTP_*`, `MRPC_API_KEY`, `METARPC_*`, `CREDENTIAL_ENCRYPTION_KEY`, `TELEGRAM_*`, or `METRICS_TOKEN` in Vercel or any `NEXT_PUBLIC_*` variable.

---

## 3. Exact Backend Production Environment Variables

Start from `.env.production.example` and inject values through your host's secret manager (never bake `.env` into Docker images and never commit `.env`). `Backend/api/src/config/env.validation.ts` **fails startup closed** if any invariant below is violated.

### Core Runtime & Safety (Mandatory)
```env
NODE_ENV=production
APP_NAME=bui-help-trading-api
APP_PORT=4000
APP_FRONTEND_URL=https://app.<your-domain>
LOG_LEVEL=info
LOG_PRETTY=false
SWAGGER_ENABLED=false
TRUST_PROXY=1
HTTP_JSON_LIMIT=1mb

# Mandatory Safety Locks — DO NOT change for initial production release
SEED_DEV_ACCOUNTS=false
DEMO_SIMULATED_TRADING_ENABLED=false
GLOBAL_TRADING_ENABLED=false
LIVE_TRADING_ENABLED=false
LIVE_TRADING_ACK=
SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY=false
IB_VERIFICATION_PROVIDER=MANUAL
```

### CORS, Auth, Cookies & Secrets
```env
CORS_ORIGINS=https://app.<your-domain>
CORS_PREVIEW_ORIGIN_REGEX=
THROTTLE_TTL_MS=60000
THROTTLE_LIMIT=60

JWT_ACCESS_SECRET=<64-char CSPRNG secret — distinct from refresh>
JWT_REFRESH_SECRET=<64-char CSPRNG secret — distinct from access>
JWT_ISSUER=bui-help-trading-api
JWT_AUDIENCE=bui-help-trading-web
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL=7d
REFRESH_COOKIE_NAME=buihelp_refresh_token
REFRESH_COOKIE_SECURE=true
REFRESH_COOKIE_DOMAIN=
```

**Critical Cookie / Domain Rule (`SameSite`):**
- **Recommended (same eTLD+1):** Frontend on `https://app.<your-domain>` and API on `https://api.<your-domain>` → use **`REFRESH_COOKIE_SAME_SITE=lax`**.
- **Cross-site fallback** (e.g., `https://<project>.vercel.app` calling `https://<host>.railway.app`): browsers **drop** `SameSite=Lax` cookies on cross-site `fetch(..., { credentials: 'include' })`. Use `REFRESH_COOKIE_SAME_SITE=none` **only** with `REFRESH_COOKIE_SECURE=true` and an exact `CORS_ORIGINS` allowlist (no wildcard `*`).

Generate strong secrets (run locally, never commit output):
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

### Persistence, Cache & Metrics
```env
MARKET_STORE_DRIVER=prisma
CACHE_DRIVER=redis
DATABASE_URL=postgresql://<user>:<pass>@<pg16-host>:5432/<db>?schema=public&sslmode=require
REDIS_HOST=<redis7-host>
REDIS_PORT=6379
REDIS_PASSWORD=<redis-password>
REDIS_URL=rediss://default:<redis-password>@<redis7-host>:6379
REDIS_KEY_PREFIX=buihelp:prod:
CREDENTIAL_ENCRYPTION_KEY=<32+ char CSPRNG AES-256-GCM key>
CREDENTIAL_ENCRYPTION_KEY_VERSION=1
METRICS_TOKEN=<32+ char bearer token protecting /api/v1/metrics>
WORKERS_EMBEDDED_ENABLED=false
```

### Email (SMTP — `DEV`/`TEST` forbidden in production)
```env
EMAIL_PROVIDER=SMTP
SMTP_HOST=<verified-tls-mail-hostname>
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=<mailbox>
SMTP_PASSWORD=<mailbox-password>
EMAIL_FROM="City Trader <connect@<your-domain>>"
```
> Note for Namecheap/cPanel shared mail hosting: use the server's real SSL hostname matching its certificate SAN (not `mail.<domain>` if the cert only covers `*.web-hosting.com`). Keep TLS verification enabled — never set `rejectUnauthorized: false`.

### Market Data, Account Provider & WebSockets
```env
MARKET_ACCESS_POLICY=AUTHENTICATED
MARKET_WS_PUBLIC_MOCK=false
WS_ENABLE_REDIS_ADAPTER=true
MARKET_ENABLED_SYMBOLS=XAUUSD
MARKET_CANDLE_DEFAULT_LIMIT=500
MARKET_CANDLE_MAX_LIMIT=1000

# Keep MOCK until written broker market-data redistribution authorization is signed
MARKET_DATA_PROVIDER=MOCK
MARKET_BROKER_SERVER=MOCK-DEMO-01
TRADING_ACCOUNT_PROVIDER=MOCK

# MetaRPC read-only safety locks (keep disabled until approved)
METARPC_ENABLED=false
METARPC_ALLOW_TERMINAL_CREATION=false
METARPC_DEMO_ONLY=true
METARPC_READ_ONLY=true
METARPC_DELETE_ON_DISCONNECT=false
```

### Calendar & Telegram
```env
ECONOMIC_CALENDAR_PROVIDER=MOCK
TELEGRAM_ENABLED=false
TELEGRAM_DELIVERY_MODE=MOCK
# In production, real Telegram requires TELEGRAM_DELIVERY_MODE=WEBHOOK over HTTPS
# plus TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET (>= 16 chars).
```

---

## 4. Production Docker Build & Deployment Commands

### Build & Push Image (from repository root)
```bash
docker build \
  -f Backend/api/Dockerfile \
  --target production \
  -t ghcr.io/city-trader/citytrader-api:<git-sha> \
  .
```

*(Never pass `.env` as a build arg or `COPY .env` into the image. Inject runtime env vars at container start via `--env-file`, Docker Compose secrets, or platform secret store.)*

### Run API + Standalone BullMQ Worker
```bash
# 1. Start API (healthcheck built into Dockerfile on /api/v1/health)
docker run -d \
  --name citytrader-api \
  --restart unless-stopped \
  --env-file /etc/citytrader/prod.env \
  -p 127.0.0.1:4000:4000 \
  ghcr.io/city-trader/citytrader-api:<git-sha>

# 2. Start dedicated BullMQ worker using the SAME image digest/tag
docker run -d \
  --name citytrader-worker \
  --restart unless-stopped \
  --env-file /etc/citytrader/prod.env \
  ghcr.io/city-trader/citytrader-api:<git-sha> \
  node Backend/api/dist/worker.js
```

### Nginx Reverse Proxy (`nginx/nginx.conf`)
1. Copy `nginx/nginx.conf` to `/etc/nginx/sites-available/citytrader-api.conf`.
2. Replace `api.example.com` with `api.<your-domain>` and point `ssl_certificate` / `ssl_certificate_key` to valid TLS certs (e.g., Certbot / Let's Encrypt).
3. Keep `proxy_read_timeout 75s`, `Upgrade` / `Connection "upgrade"` on `/socket.io/`, and IP restriction (`deny all` outside VPC/loopback) on `/api/v1/metrics`.
4. Reload safely:
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

### DNS & Domains
- `app.<your-domain>` → CNAME/A to **Vercel** (Production branch `main`).
- `api.<your-domain>` → A/CNAME to **Backend VPS / Railway / Render** with HTTPS/WSS (`TLSv1.2+`).
- Ensure `APP_FRONTEND_URL` and `CORS_ORIGINS` match `https://app.<your-domain>` **exactly** (no trailing slash).

---

## 5. Database Migrations & Seed Safety (PostgreSQL 16)

Current migrations (`7` total in `database/prisma/migrations/`):
1. `20261228000000_init`
2. `20261229000000_phase3_auth_ib`
3. `20261229120000_phase4_signals_risk`
4. `20261229140000_phase5_mt5_trade_manager`
5. `20261229153000_phase6_news_telegram_journal`
6. `20261229160000_vip_member_role_remove_ib_gate`
7. `20261229170000_phase6_1_metarpc_provider`

### Safe Production Migration Procedure
1. **Back up first** (Section 6).
2. Validate schema:
   ```bash
   pnpm --filter @bui-help/database db:validate
   ```
3. Apply migrations using **`migrate deploy` only** (**never** `prisma migrate dev` or `prisma migrate reset`!):
   ```bash
   DATABASE_URL="$PROD_DATABASE_URL" pnpm db:migrate
   ```
4. Seed reference roles/symbol metadata (**`SEED_DEV_ACCOUNTS=false`** — zero dev users created!):
   ```bash
   NODE_ENV=production SEED_DEV_ACCOUNTS=false DATABASE_URL="$PROD_DATABASE_URL" pnpm db:seed
   ```
5. Verify row invariants:
   - `system_settings` row `trading.live_enabled` has `enabled: false`.
   - `users` count is `0` on a fresh database (no test accounts created).

---

## 6. Backup & Restore Procedures

### Daily Automated Logical Backup
```bash
mkdir -p /var/backups/citytrader
pg_dump --format=custom --no-owner --no-privileges "$PROD_DATABASE_URL" \
  > "/var/backups/citytrader/citytrader_$(date -u +%Y%m%dT%H%M%SZ).dump"
```
- Encrypt and replicate off-host (S3/GCS/B2) with **30-day minimum retention**.
- Verify Redis AOF persistence (`appendonly yes`) is enabled on Redis 7.

### Restore Drill (Isolated Target DB — Quarterly)
```bash
pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname="$RECOVERY_DATABASE_URL" \
  /var/backups/citytrader/<backup>.dump
```

---

## 7. Health Checks, Logging & Monitoring

| Endpoint | Auth | Expected Production Response |
| --- | --- | --- |
| `GET https://api.<your-domain>/api/v1/health` | Public | `200` with `status: "ok"`, `drivers.persistence: "prisma"`, `drivers.cache: "redis"`, `tradingSafety.globalTradingEnabled: false`, `tradingSafety.liveTradingEnabled: false` |
| `GET https://api.<your-domain>/api/v1/ready` | Public | `200` with `status: "ready"`, `dependencies.database.ok: true`, `dependencies.cache.ok: true` (`503` if degraded) |
| `GET https://api.<your-domain>/api/v1/metrics` | `Authorization: Bearer <METRICS_TOKEN>` (or internal VPC IP) | `200` Prometheus text; `401`/`403` when called unauthenticated externally |

**Logging & Alerting:**
- Structured JSON logs (`pino`, `LOG_PRETTY=false`) with automatic secret/PII redaction (`authorization`, `cookie`, `password`, `token`, `secret`, `apiKey`, `credentialSecret`, `smtpPassword`, `telegramBotToken`, `telegramWebhookSecret`).
- Ship container stdout/stderr to centralized log retention (minimum 30 days).
- Alert on: `/api/v1/ready` returning `503`, elevated `5xx` rate, Redis/Postgres disconnect, SMTP failures (`Failed delivering SMTP email`), worker queue dead-letter count, or any change to `tradingSafety`.

---

## 8. Post-Deployment Verification Smoke Test

Run immediately after deploying both Frontend and Backend (use a disposable test account, no real broker funds):

1. `curl -sf https://api.<your-domain>/api/v1/health` — confirm `prisma`, `redis`, `globalTradingEnabled: false`, `liveTradingEnabled: false`.
2. `curl -sf https://api.<your-domain>/api/v1/ready` — confirm DB & Redis `ok: true`.
3. `curl -i https://api.<your-domain>/api/v1/metrics` — confirm `401`/`403` without `METRICS_TOKEN`.
4. `curl -i https://api.<your-domain>/api/docs` — confirm `404` (`SWAGGER_ENABLED=false`).
5. Browser on `https://app.<your-domain>`:
   - Register → receive real SMTP email with `City Trader Community` subject → click verify link (`emailVerified: true`).
   - Login → hard reload → confirm silent `HttpOnly` refresh succeeds (zero tokens in `localStorage`, `sessionStorage`, or DOM).
   - Check `/`: XAUUSD chart loads (`M1`–`D1`), honest `Mock feed` (or authorized `Live feed`) badge, `24h change N/A`, zero Buy/Sell/Close buttons.
   - Check `/accounts`: `/account` WS shows `Stream live`, connect `MOCK` demo account (`DEMO` only; `LIVE` blocked), verify `Account summary` (`Account-wide`), `Positions` (`XAUUSD` only, 64-bit ticket strings), `Exposure`, and withheld `History` tab.
   - Check `/settings`: profile save, active sessions list, sign out redirects to `/login` and clears sockets/state.

---

## 9. Rollback Procedure

### Frontend (Vercel)
- In **Vercel → Deployments**, select the previous known-good Production deployment and click **Instant Rollback** (zero rebuild needed).

### Backend API & Worker (Docker)
```bash
# Keep previous image tag (<prev-sha>) pulled locally / in registry
docker stop citytrader-api citytrader-worker
docker rm citytrader-api citytrader-worker

docker run -d --name citytrader-api --restart unless-stopped \
  --env-file /etc/citytrader/prod.env -p 127.0.0.1:4000:4000 \
  ghcr.io/city-trader/citytrader-api:<prev-sha>

docker run -d --name citytrader-worker --restart unless-stopped \
  --env-file /etc/citytrader/prod.env \
  ghcr.io/city-trader/citytrader-api:<prev-sha> \
  node Backend/api/dist/worker.js

curl -sf https://api.<your-domain>/api/v1/ready
```

### Database Rollback
- All Phase 3–6.1 migrations are **additive**. Do **not** run destructive down migrations against live user data.
- If a migration genuinely corrupts data, pause API/worker traffic, restore the pre-deploy `pg_dump` backup to a **new** database, verify integrity, point `DATABASE_URL` to the restored DB, and restart with `<prev-sha>`.

---

## 10. Known Pre-Release Blockers & Owner Sign-Off Items

Before promoting `develop` → `main` for official public production launch, review and explicitly resolve or accept each item:

1. **Incomplete Frontend Screens (Phases 5–7):** `/calendar`, `/notifications`, `/journal`, `/analytics`, and `/signals` (VIP-gated) are currently placeholder routes (Phases 0–4 are complete).
2. **Backend/API Contract Gaps:** `GET /api/v1/accounts/{id}/history` lacks `?symbol=` filtering (History tab intentionally withheld); `QuoteSnapshotDto` lacks 24h range/change fields (`N/A` displayed).
3. **Broker Data Redistribution & Upstream Read-Only Verification:** Keep `MARKET_DATA_PROVIDER=MOCK` until written broker authorization is signed. Upstream `METARPC` terminal-level read-only status remains `NOT_VERIFIED`.
4. **GitHub Visibility:** `City-Trader/citytrader_tradingsystem` is currently `isPrivate: false` (public) — confirm intended org visibility.
5. **CI Coverage Gap:** `.github/workflows/ci.yml` validates Backend/database/Python only; `Frontend/` lint/typecheck/build is verified locally and via Vercel Preview, not yet inside GitHub Actions.
6. **External Hosting & Secrets:** Provision production VPS/Railway/Render, managed PostgreSQL 16 + Redis 7, custom domain DNS/TLS, SMTP credentials, and Vercel Production env vars (`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`) before going live — **no hosting purchased or billable resources created automatically**.
7. **OpenAPI Documentation Re-export:** After PR #23 (`City Trader Community` rebrand) merges, re-run `pnpm openapi:export` and `npm run openapi:types` in a future PR to refresh the 2 `@example` comments inside `Frontend/src/types/api-schema.d.ts`.
