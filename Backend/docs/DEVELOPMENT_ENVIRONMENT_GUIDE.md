# City Trader — Development Environment & Seed Accounts Guide

## 1. Prerequisites

- Node.js `>= 22.0.0` and `pnpm >= 10.0.0` (`pnpm.cmd` on Windows PowerShell 5.1 if script execution policy blocks `.ps1`)
- Optional local infrastructure (required for live PostgreSQL/Redis/BullMQ testing; otherwise use memory drivers):
  - PostgreSQL 16
  - Redis 7
- Python 3.10+ (only when testing the optional `Backend/mt5-bridge/`)

## 2. Environment Setup

Copy `.env.example` to `.env` (never commit `.env` or any real secrets).

### Minimal Local Memory-Mode Run (No Docker Required)

```powershell
$env:NODE_ENV="development"
$env:MARKET_STORE_DRIVER="memory"
$env:CACHE_DRIVER="memory"
$env:MARKET_DATA_PROVIDER="MOCK"
$env:MARKET_WS_PUBLIC_MOCK="true"
$env:SWAGGER_ENABLED="true"
pnpm.cmd build
pnpm.cmd start
```

Backend endpoints:

- REST API: `http://localhost:4000/api/v1`
- Swagger UI: `http://localhost:4000/api/docs`
- Health check: `http://localhost:4000/api/v1/health`

## 3. Safe Default Defaults & Safety Switches

- `MARKET_DATA_PROVIDER=MOCK` (simulated data; never labeled `LIVE`)
- `TRADING_ACCOUNT_PROVIDER=MOCK`
- `METARPC_ENABLED=false`
- `GLOBAL_TRADING_ENABLED=false`
- `LIVE_TRADING_ENABLED=false`
- `SEED_DEV_ACCOUNTS=false`

Note: `BROKER_CREDENTIALS_KEY_B64` was unused and has been removed from all `.env*.example` templates. Use `CREDENTIAL_ENCRYPTION_KEY` (AES-256-GCM, `>= 32` chars in staging/production) and `CREDENTIAL_ENCRYPTION_KEY_VERSION=1`.

## 4. Opt-In Development Seed Accounts (Phase 7D)

By default, `pnpm.cmd db:seed` inserts **only** roles, `MOCK-DEMO-01`, the mock `XAUUSD` specification, inactive strategy placeholder, and safe `SystemSetting` values (`trading.global_enabled=false`, `trading.live_enabled=false`).

To additionally create synthetic development user accounts and `MOCK` fixtures in PostgreSQL (strictly in `development` or `test`):

```powershell
$env:NODE_ENV="development"
$env:DATABASE_URL="postgresql://buihelp:<password>@localhost:5432/buihelp_trading?schema=public"
$env:SEED_DEV_ACCOUNTS="true"
$env:DEV_SEED_PASSWORD="<choose-a-strong-12plus-char-local-password>"
pnpm.cmd db:seed
```

### Seed Guardrails

- **No default password:** Throws immediately if `DEV_SEED_PASSWORD` is missing, shorter than 12 characters, or matches weak/placeholder strings.
- **Never logged:** Passwords and Argon2id hashes are never printed to stdout/stderr or committed.
- **Hard environment refusal:** Refuses to run in `NODE_ENV=staging` or `NODE_ENV=production` (`validateDevSeedConfig` + Joi `envValidationSchema`).
- **Idempotent & non-destructive:** Existing user records are never overwritten when re-running `db:seed`.

### Seeded Synthetic Accounts

| Email | Verified | Roles | Fixture State |
| --- | --- | --- | --- |
| `dev.user@citytrader.local` | Yes | `USER` | Empty journal history (for empty-state UI testing) + welcome notification |
| `dev.unverified@citytrader.local` | No | `USER` | Unverified email state (`EMAIL_VERIFICATION_REQUIRED` checks) |
| `dev.vip@citytrader.local` | Yes | `USER`, `VIP_MEMBER` | `ACTIVE` `Membership` (+90d), `MOCK-900001` demo account, 1 open position, 4 simulated journal entries (winner, loser, commission, swap, 2 partial-close legs) |
| `dev.vip-expired@citytrader.local` | Yes | `USER` | `EXPIRED` `Membership` (-7d); non-VIP signal gating test |
| `dev.admin@citytrader.local` | Yes | `USER`, `ADMIN` | Operations admin (denied on `SUPER_ADMIN`-only role/suspend routes) |
| `dev.superadmin@citytrader.local` | Yes | `USER`, `SUPER_ADMIN` | Full admin & role/suspend management |
| `dev.legacy-ib@citytrader.local` | Yes | `USER`, `IB_VERIFIED_MEMBER` | Historical `VERIFIED` `IBVerification` record; **not** promoted to `VIP_MEMBER` |

All seeded events, notifications, broker accounts, positions, and journal entries are explicitly marked `MOCK` / `isSimulated: true`.

## 5. Connecting the Separate `Frontend/` App

- Keep `Frontend/` using its own `npm` / `package-lock.json` (`npm.cmd install` / `npm.cmd run dev` on Windows).
- Set `Frontend/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
NEXT_PUBLIC_WS_URL=http://localhost:4000
```

- Ensure backend `CORS_ORIGINS` includes the frontend origin (e.g., `http://localhost:3000` or `http://localhost:3001`).
- Note: The standalone local demo dashboard (`city-trader-demo-ui/`) is **outside** this repository.
