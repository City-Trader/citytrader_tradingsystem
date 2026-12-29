# City Trader — Staging Deployment & Integration Guide

## 1. Staging Isolation Rules

Staging must use completely separate infrastructure and credentials from Production:

- Separate PostgreSQL 16 database (`buihelp_staging` / staging host)
- Separate Redis 7 instance and key prefix (`REDIS_KEY_PREFIX=buihelp:staging:`)
- Separate `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (distinct, `>= 32` chars)
- Separate `CREDENTIAL_ENCRYPTION_KEY` (`>= 32` chars, AES-256-GCM)
- Separate `APP_FRONTEND_URL`, `CORS_ORIGINS`, and anchored `CORS_PREVIEW_ORIGIN_REGEX`
- Template file: [.env.staging.example](../../.env.staging.example) (placeholders only — never commit real secrets)

## 2. Hardened Staging Startup Checks (`env.validation.ts`)

Phase 7E extends strict production validation to `NODE_ENV=staging`. Startup fails immediately if any of the following are misconfigured:

- `SEED_DEV_ACCOUNTS=true` (strictly forbidden in `staging` and `production`)
- `MARKET_STORE_DRIVER=memory` or `CACHE_DRIVER=memory`
- `MARKET_WS_PUBLIC_MOCK=true` or `MARKET_ACCESS_POLICY=PUBLIC_MOCK`
- `EMAIL_PROVIDER=DEV` or `TEST`, or missing `SMTP_HOST` when `EMAIL_PROVIDER=SMTP`
- `IB_VERIFICATION_PROVIDER=MOCK` or `SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY=true`
- `REFRESH_COOKIE_SECURE=false`
- Wildcard `CORS_ORIGINS=*` or unanchored `CORS_PREVIEW_ORIGIN_REGEX`
- Weak, placeholder, or identical `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`
- Weak or placeholder `CREDENTIAL_ENCRYPTION_KEY`
- `TRUST_PROXY=true` or `TRUST_PROXY=*` (must be an explicit hop count like `1`, IP/CIDR list, or `loopback`/`uniquelocal`)
- `SWAGGER_PROTECT_TOKEN` shorter than 16 characters when configured
- `HTTP_JSON_LIMIT` not matching `/^\d+(b|kb|mb)$/i` (default `1mb`)
- `TELEGRAM_ENABLED=true` with `MOCK` or `POLLING` mode (must use `WEBHOOK` over HTTPS with token + `>= 16`-char secret)

## 3. Reverse Proxy, Body Limits & Swagger Protection

- **`TRUST_PROXY`:** Set to `1` behind a single Nginx/Railway/Render reverse proxy hop (or an explicit CIDR list). Never blindly set `true` or `*`.
- **`HTTP_JSON_LIMIT`:** Defaults to `1mb` via NestJS `useBodyParser('json' | 'urlencoded')`, aligned with `JOURNAL_CSV_MAX_BYTES=1048576`.
- **`SWAGGER_PROTECT_TOKEN`:** When `SWAGGER_ENABLED=true` in staging, set a strong random token (`>= 16` chars). Requests to `/api/docs`, `/api/docs-json`, and `/api/docs-yaml` must present `Authorization: Bearer <token>` or `X-Swagger-Token: <token>` (verified via constant-time `timingSafeEqual`).
- **`METRICS_TOKEN`:** Protect `/api/v1/metrics` in staging and production for internal Prometheus scraping only — never call `/metrics` from browsers.

## 4. Cookies, CSRF & CORS for Next.js / Vercel Staging

- Refresh cookie remains `buihelp_refresh_token` (`HttpOnly`, `Secure`, path `/api/v1/auth`) for backward compatibility.
- Prefer same-site custom subdomains (e.g., `staging.example.com` + `staging-api.example.com`) with `REFRESH_COOKIE_SAME_SITE=lax` so browsers send cookies reliably without loosening cross-site security.
- If cross-site Vercel preview URLs must call staging directly, use `REFRESH_COOKIE_SAME_SITE=none` with `REFRESH_COOKIE_SECURE=true`, or route auth calls through a Next.js BFF proxy.
- Always configure exact `CORS_ORIGINS` and anchored `CORS_PREVIEW_ORIGIN_REGEX` (e.g., `^https://city-trader-frontend(-[a-z0-9-]+)?\.vercel\.app$`).

## 5. Worker Process & Safety Checklist

- Run API (`pnpm.cmd start`) and BullMQ worker (`pnpm.cmd worker:start`) as separate services when scaling horizontally (`WORKERS_EMBEDDED_ENABLED=false` on API replicas).
- Apply database migrations before starting new replicas: `pnpm.cmd db:migrate`.
- Verify defaults remain safe:
  - `MARKET_DATA_PROVIDER=MOCK` (until broker data redistribution permission and authorized feed setup are complete)
  - `TRADING_ACCOUNT_PROVIDER=MOCK`
  - `DEMO_SIMULATED_TRADING_ENABLED=false`
  - `GLOBAL_TRADING_ENABLED=false`
  - `LIVE_TRADING_ENABLED=false`
- **No deployment executed:** This document is preparation only; staging deployment requires explicit owner approval.
