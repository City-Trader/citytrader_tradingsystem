# City Trader — Production Deployment Guide (Oracle Cloud Always Free ARM64 VPS + Vercel)

> **Status:** `READY_FOR_OWNER_APPROVAL` — **Do NOT deploy publicly, purchase hosting, enable real-money trading, or switch off `MOCK` data without explicit owner approval.**
>
> **Current Production Topology:**
> - **Production branch:** `main`
> - **Frontend (already live on Vercel):** `https://citytrader-tradingsystem.vercel.app` (`Root Directory: Frontend`)
> - **Backend target host:** **Oracle Cloud Always Free ARM64 (`aarch64`) Ubuntu VPS** (`docker-compose.production.yml` + `Backend/api/Dockerfile --target production`)
>
> **Mandatory Safety Posture (enforced in Compose & `env.validation.ts`):**
> - `GLOBAL_TRADING_ENABLED=false`
> - `LIVE_TRADING_ENABLED=false`
> - `DEMO_SIMULATED_TRADING_ENABLED=false`
> - `tradeExecution=false` (server-side entitlement)
> - `SEED_DEV_ACCOUNTS=false`
> - `MARKET_DATA_PROVIDER=MOCK`
> - `TRADING_ACCOUNT_PROVIDER=MOCK`
> - `METARPC_ENABLED=false`
> - `METARPC_ALLOW_TERMINAL_CREATION=false`
> - `METARPC_DELETE_ON_DISCONNECT=false`
> - `METARPC_DEMO_ONLY=true`, `METARPC_READ_ONLY=true`

---

## 1. ARM64 (`linux/arm64`) Compatibility Matrix

Verified against package manifests, npm registry metadata, and official multi-arch Docker image tags:

| Component / Dependency | Version | ARM64 (`linux/arm64` Alpine/musl) | Notes |
| --- | --- | --- | --- |
| Base image (`Backend/api/Dockerfile`) | `node:22-alpine` | **Supported** (official multi-arch) | Production stage builds cleanly without changing Dockerfile |
| `@node-rs/argon2` | `2.2.2` | **Supported** | Verified `@node-rs/argon2-linux-arm64-musl` in npm `optionalDependencies` — zero C++ compile step |
| `prisma` / `@prisma/client` | `6.19.3` | **Supported** (`native` target) | Generates `linux-musl-arm64-openssl-3.0.x` when built natively on the ARM64 VPS. If Alpine ever prints `Error loading shared library libssl.so.3`, check OpenSSL 3 library presence |
| `postgres` | `postgres:16-alpine` | **Supported** (official multi-arch) | Runs exclusively on private `citytrader_data` Docker network |
| `redis` | `redis:7-alpine` | **Supported** (official multi-arch) | AOF persistence (`--appendonly yes --appendfsync everysec`) + password auth |
| `nginx` | `nginx:1.27-alpine` | **Supported** (official multi-arch) | Only container exposing ports `80` and `443` |
| `bullmq` / `ioredis` / `socket.io` / `@socket.io/redis-adapter` | `6.9.4` / `5.11.1` / `4.8.4` / `8.3.0` | **Supported** (pure JS/TS) | Zero native `.node` addons |
| `nodemailer` / `grammy` / `decimal.js` | `11.4.1` / `1.48.1` / `10.6.0` | **Supported** (pure JS/TS) | Zero native `.node` addons |

> **Honest Local Verification Limit:** This audit workstation is `windows/amd64` with Docker Desktop stopped, so the native `linux/arm64` Docker image build **must** be executed on the Oracle ARM64 VPS (or via `docker buildx --platform linux/arm64`) during initial staging setup before cutover.

---

## 2. Files Prepared (Dev Files Preserved Untouched)

- **`docker-compose.yml`** — preserved for local development only (**never** use in production).
- **`nginx/nginx.conf`** — preserved untouched.
- **`Backend/api/Dockerfile`** — used as-is (`target: production`).
- **`.dockerignore`** *(new)* — excludes `.env*` (except `*.example`), `.git`, `node_modules`, `Frontend`, `Backend/docs`, `Backend/mt5-bridge`, `dist`, `.next`, `.vercel`, backups, keys, logs, ZIPs, and images from Docker build context (keeps `database/prisma/migrations/*.sql`).
- **`docker-compose.production.yml`** *(new)* — runs `postgres`, `redis`, `api`, `worker`, and `nginx` (plus on-demand `certbot` profile):
  - `citytrader_data` (`internal: true`): `postgres`, `redis`, `api`, `worker` only — **zero exposed `5432`/`6379` ports, zero internet egress for DB/Redis**.
  - `citytrader_edge`: `nginx`, `api`, `worker` — **only `nginx` exposes `80`/`443` publicly** (API port `4000` stays internal).
  - Log rotation (`10m × 5` files per service), `no-new-privileges:true`, restart policies, and health checks on every container.
- **`nginx/nginx.production.conf`** *(new)* — TLS 1.2/1.3, HSTS, ACME webroot, loopback `/nginx-health`, WebSocket upgrades on `/socket.io/`, private-only `/api/v1/metrics`, rate-limited `/api/`.
- **`scripts/backup-postgres-encrypted.sh`** *(new)* — AES-256-CBC (PBKDF2 200k iterations) encrypted daily `pg_dump` with SHA-256 checksum and 30-day rotation.

---

## 3. Oracle Cloud Always Free VPS Provisioning & Firewall Hardening

1. **Create Free Compute Instance** (Always Free eligible — do NOT upgrade account):
   - Shape: `VM.Standard.A1.Flex` (ARM64 Ampere — up to `4` OCPU / `24` GB RAM total Always Free; e.g. `2` OCPU / `12` GB RAM leaves comfortable headroom).
   - OS: **Ubuntu 24.04 LTS (ARM64 / aarch64)**.
   - Authentication: **SSH public key only** (never password login).
   - Boot volume: default Always Free eligible size (≤ 200 GB total across tenancy).

2. **Oracle Cloud VCN Security List (Ingress Rules):**
   - Allow **TCP `22`** from **YOUR_IP/32** only (SSH).
   - Allow **TCP `80`** from `0.0.0.0/0` (Let's Encrypt ACME + HTTPS redirect).
   - Allow **TCP `443`** from `0.0.0.0/0` (HTTPS & WSS Socket.IO).
   - **DO NOT** open TCP `4000`, `5432`, or `6379`!

3. **Ubuntu OS Hardening (SSH + UFW + Oracle `iptables` note):**
   ```bash
   # System updates & unattended security upgrades
   sudo apt-get update && sudo apt-get upgrade -y
   sudo apt-get install -y ca-certificates curl gnupg git openssl ufw unattended-upgrades

   # Disable SSH password login & root login (keep your current SSH session open until tested!)
   sudo tee /etc/ssh/sshd_config.d/99-citytrader-hardening.conf > /dev/null <<'EOF'
   PasswordAuthentication no
   KbdInteractiveAuthentication no
   PermitRootLogin no
   PubkeyAuthentication yes
   EOF
   sudo sshd -t && sudo systemctl reload ssh

   # Restrictive UFW firewall (replace YOUR_IP with your real IP/CIDR)
   sudo ufw default deny incoming
   sudo ufw default allow outgoing
   sudo ufw allow from YOUR_IP/32 to any port 22 proto tcp
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw --force enable
   sudo ufw status verbose
   ```
   > **Oracle Ubuntu Trap:** Default Oracle images include `iptables` `REJECT` rules ahead of UFW rules. Verify external reachability of `80`/`443` after configuring both the Oracle VCN Security List and `ufw`; never flush all `iptables` blindly (Docker manages its own NAT/FORWARD chains!).

4. **Install Docker Engine & Compose v2 on Ubuntu ARM64:**
   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker "$USER"
   newgrp docker
   docker version
   docker compose version
   uname -m   # Expected: aarch64
   ```

---

## 4. Domain, DNS & Repository Setup

1. Point an **A record** for `ACTUAL_API_DOMAIN` (e.g., `api.yourdomain.com`) to the Oracle VPS public IPv4 (disable proxy/orange cloud during initial Let's Encrypt issuance if using Cloudflare, or use DNS-01).
2. Clone the repo (`main` branch only):
   ```bash
   sudo mkdir -p /opt/citytrader && sudo chown "$USER":"$USER" /opt/citytrader
   git clone --branch main --single-branch https://github.com/City-Trader/citytrader_tradingsystem.git /opt/citytrader
   cd /opt/citytrader
   ```
3. Substitute your real API domain in `nginx/nginx.production.conf`:
   ```bash
   sed -i 's/ACTUAL_API_DOMAIN/api.yourdomain.com/g' nginx/nginx.production.conf
   grep -n "server_name\|ssl_certificate" nginx/nginx.production.conf
   ```

---

## 5. Production Environment Setup (`.env.production`)

Create `/opt/citytrader/.env.production` with strict permissions (`chmod 600`):

```bash
cp .env.production.example .env.production
chmod 600 .env.production
```

Generate distinct CSPRNG secrets (do **not** reuse across variables):
```bash
echo "JWT_ACCESS_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")"
echo "JWT_REFRESH_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")"
echo "CREDENTIAL_ENCRYPTION_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")"
echo "METRICS_TOKEN=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")"
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
echo "REDIS_PASSWORD=$(openssl rand -hex 24)"
```

*(Or use `openssl rand -base64 48 | tr -d '=+/'` if `node` is not installed on the host.)*

Required values inside `/opt/citytrader/.env.production` (**NO `localhost` URLs!**):

```env
NODE_ENV=production
APP_NAME=citytrader-api
APP_PORT=4000
APP_FRONTEND_URL=https://citytrader-tradingsystem.vercel.app
LOG_LEVEL=info
LOG_PRETTY=false
SWAGGER_ENABLED=false
TRUST_PROXY=1
HTTP_JSON_LIMIT=1mb

# CORS & Cross-Site Cookies for Vercel frontend
# Because https://citytrader-tradingsystem.vercel.app and https://ACTUAL_API_DOMAIN
# are DIFFERENT eTLD+1 sites, REFRESH_COOKIE_SAME_SITE MUST be "none" with Secure=true!
# (If you later attach matching custom domains app.<domain> & api.<domain>, switch to "lax".)
CORS_ORIGINS=https://citytrader-tradingsystem.vercel.app
CORS_PREVIEW_ORIGIN_REGEX=
REFRESH_COOKIE_NAME=buihelp_refresh_token
REFRESH_COOKIE_SAME_SITE=none
REFRESH_COOKIE_SECURE=true
REFRESH_COOKIE_DOMAIN=

# Database & Redis (private Docker service names; NEVER exposed publicly)
POSTGRES_USER=citytrader
POSTGRES_PASSWORD=<generated-pg-password>
POSTGRES_DB=citytrader_prod
DATABASE_URL=postgresql://citytrader:<generated-pg-password>@postgres:5432/citytrader_prod?schema=public

REDIS_HOST=redis
REDIS_PORT=6379
REDIS_PASSWORD=<generated-redis-password>
REDIS_URL=redis://default:<generated-redis-password>@redis:6379
REDIS_KEY_PREFIX=citytrader:prod:

# Email (SMTP required; DEV/TEST forbidden in production)
EMAIL_PROVIDER=SMTP
SMTP_HOST=<verified-ssl-mail-host>
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=<mailbox>
SMTP_PASSWORD=<mailbox-password>
EMAIL_FROM="City Trader <connect@<your-domain>>"

# Auth & Encryption secrets
JWT_ACCESS_SECRET=<generated-access-secret>
JWT_REFRESH_SECRET=<generated-refresh-secret>
JWT_ISSUER=bui-help-trading-api
JWT_AUDIENCE=bui-help-trading-web
CREDENTIAL_ENCRYPTION_KEY=<generated-encryption-key>
CREDENTIAL_ENCRYPTION_KEY_VERSION=1
METRICS_TOKEN=<generated-metrics-token>

# Mandatory Safety Locks
MARKET_STORE_DRIVER=prisma
CACHE_DRIVER=redis
MARKET_WS_PUBLIC_MOCK=false
MARKET_ACCESS_POLICY=AUTHENTICATED
WORKERS_EMBEDDED_ENABLED=false
SEED_DEV_ACCOUNTS=false
DEMO_SIMULATED_TRADING_ENABLED=false
GLOBAL_TRADING_ENABLED=false
LIVE_TRADING_ENABLED=false
LIVE_TRADING_ACK=
SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY=false
MARKET_DATA_PROVIDER=MOCK
MARKET_BROKER_SERVER=MOCK-DEMO-01
TRADING_ACCOUNT_PROVIDER=MOCK
METARPC_ENABLED=false
METARPC_ALLOW_TERMINAL_CREATION=false
METARPC_DELETE_ON_DISCONNECT=false
METARPC_DEMO_ONLY=true
METARPC_READ_ONLY=true
ECONOMIC_CALENDAR_PROVIDER=MOCK
TELEGRAM_ENABLED=false
TELEGRAM_DELIVERY_MODE=MOCK
```

---

## 6. First-Time SSL Certificate (Let's Encrypt)

Before starting `nginx` (which expects TLS certs at `/etc/letsencrypt/live/ACTUAL_API_DOMAIN/`):

```bash
cd /opt/citytrader
mkdir -p certbot/www certbot/conf

# Issue first cert using standalone HTTP-01 on port 80
docker compose --env-file .env.production -f docker-compose.production.yml \
  --profile certbot run --rm -p 80:80 certbot certonly \
  --standalone \
  --preferred-challenges http \
  -d ACTUAL_API_DOMAIN \
  --email you@yourdomain.com \
  --agree-tos \
  --no-eff-email
```

Auto-renewal cron (zero-downtime webroot renewal + nginx reload, twice daily):
```bash
sudo tee /etc/cron.d/citytrader-certbot > /dev/null <<'EOF'
17 3,15 * * * root cd /opt/citytrader && docker compose --env-file .env.production -f docker-compose.production.yml --profile certbot run --rm certbot renew --webroot -w /var/www/certbot --quiet && docker compose --env-file .env.production -f docker-compose.production.yml exec -T nginx nginx -s reload
EOF
```

---

## 7. Build, Safe Migrations & Start Stack (ARM64 Native)

```bash
cd /opt/citytrader
export IMAGE_TAG="$(git rev-parse --short HEAD)"

# 1. Validate compose interpolation (no secrets printed if using -q)
docker compose --env-file .env.production -f docker-compose.production.yml config --quiet

# 2. Build production image natively on ARM64 (uses Backend/api/Dockerfile target: production)
docker compose --env-file .env.production -f docker-compose.production.yml build api

# 3. Start private PostgreSQL 16 and Redis 7 first
docker compose --env-file .env.production -f docker-compose.production.yml up -d postgres redis

# 4. Wait until postgres & redis report (healthy)
docker compose --env-file .env.production -f docker-compose.production.yml ps

# 5. Apply production migrations safely (NEVER use migrate reset or migrate dev!)
docker compose --env-file .env.production -f docker-compose.production.yml run --rm --no-deps api \
  sh -c "cd /app && ./database/node_modules/.bin/prisma migrate deploy --schema=database/prisma/schema.prisma"

# 6. Start API, separate BullMQ Worker, and Nginx TLS proxy
docker compose --env-file .env.production -f docker-compose.production.yml up -d api worker nginx

# 7. Check all 5 containers are running & healthy
docker compose --env-file .env.production -f docker-compose.production.yml ps
```

> **Note on `db:seed`:** Production reference seed (`roles`, symbol metadata) runs with `SEED_DEV_ACCOUNTS=false`. If needed on an empty DB, run the compiled seed or use a one-shot `builder` stage container (`prisma db seed` requires `tsx` devDependency, which is intentionally excluded from the lean production runtime image!). Verify `users` count stays `0` and `trading.live_enabled` is `false`.

---

## 8. Configure Vercel Frontend Integration

In **Vercel → Project (`citytrader-tradingsystem`) → Settings → Environment Variables → Production**:

```env
NEXT_PUBLIC_API_URL=https://ACTUAL_API_DOMAIN/api/v1
NEXT_PUBLIC_WS_URL=https://ACTUAL_API_DOMAIN
```

- `NEXT_PUBLIC_API_URL` **must** include `/api/v1` (no trailing slash).
- `NEXT_PUBLIC_WS_URL` **must NOT** include `/api/v1`.
- **Redeploy** the Production deployment in Vercel after saving env vars (`NEXT_PUBLIC_*` values are baked in at build time!).
- Keep **Root Directory** = `Frontend`, **Install Command** = `npm ci`, **Build Command** = `npm run build`, **Production Branch** = `main`.

---

## 9. Verification & Smoke Test Checklist

Run these against `https://ACTUAL_API_DOMAIN` and `https://citytrader-tradingsystem.vercel.app`:

```bash
# 1. Health check (confirm prisma, redis, MOCK, trading false/false)
curl -sf https://ACTUAL_API_DOMAIN/api/v1/health

# 2. Readiness check (confirm database.ok=true, cache.ok=true)
curl -sf https://ACTUAL_API_DOMAIN/api/v1/ready

# 3. Verify metrics is blocked externally without METRICS_TOKEN (expect 401/403)
curl -i https://ACTUAL_API_DOMAIN/api/v1/metrics

# 4. Verify Swagger UI is disabled (expect 404)
curl -i https://ACTUAL_API_DOMAIN/api/docs

# 5. Verify internal DB/Redis ports are NOT exposed publicly (from an external machine!)
# Both must fail / timeout:
nc -zv -w 3 ACTUAL_API_DOMAIN 5432 || echo "OK: 5432 closed"
nc -zv -w 3 ACTUAL_API_DOMAIN 6379 || echo "OK: 6379 closed"

# 6. Verify BullMQ worker logs show schedulers registered
docker compose --env-file .env.production -f docker-compose.production.yml logs --tail=30 worker

# 7. Verify PostgreSQL persistence across restart
docker compose --env-file .env.production -f docker-compose.production.yml restart postgres api
curl -sf https://ACTUAL_API_DOMAIN/api/v1/ready
```

Browser checks on **`https://citytrader-tradingsystem.vercel.app`**:
1. Register disposable test user → verify real SMTP email arrives (`City Trader Community` subject) → click link → `emailVerified: true`.
2. Sign in → verify `HttpOnly; Secure; SameSite=None` refresh cookie is stored (zero tokens in `localStorage`/`sessionStorage`/DOM).
3. Hard-reload (`Ctrl+Shift+R`) → verify silent session refresh succeeds across cross-site origins!
4. Check `/`: XAUUSD chart loads (`M1`–`D1`), honest amber `Mock feed` badge, `/market` Socket.IO stays connected over `wss://`, `24h change N/A`, zero Buy/Sell/Close buttons.
5. Check `/accounts`: `/account` Socket.IO shows `Stream live`, connect `MOCK` demo account (`DEMO` only), verify `Account summary`, `Positions` (`XAUUSD` only), `Exposure`, and withheld `History` tab.
6. Sign out → verify redirect to `/login` and sockets disconnected.

---

## 10. Encrypted Daily Backups, Restore Drill & Rollback

### Setup Encrypted Daily Backup
```bash
sudo install -d -m 700 /etc/citytrader /var/backups/citytrader
sudo openssl rand -base64 48 | sudo tee /etc/citytrader/backup.key > /dev/null
sudo chmod 600 /etc/citytrader/backup.key
# Store a separate offline copy of /etc/citytrader/backup.key in your password manager!

chmod +x /opt/citytrader/scripts/backup-postgres-encrypted.sh
sudo /opt/citytrader/scripts/backup-postgres-encrypted.sh

# Schedule daily at 02:15 UTC
sudo tee /etc/cron.d/citytrader-backup > /dev/null <<'EOF'
15 2 * * * root BACKUP_DIR=/var/backups/citytrader BACKUP_KEY_FILE=/etc/citytrader/backup.key COMPOSE_FILE=/opt/citytrader/docker-compose.production.yml ENV_FILE=/opt/citytrader/.env.production /opt/citytrader/scripts/backup-postgres-encrypted.sh >> /var/log/citytrader-backup.log 2>&1
EOF
```

### Restore Drill (Isolated Target DB — Never overwrite live DB unverified)
```bash
sha256sum -c /var/backups/citytrader/citytrader_<STAMP>.dump.enc.sha256
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass file:/etc/citytrader/backup.key \
  -in /var/backups/citytrader/citytrader_<STAMP>.dump.enc \
  -out /tmp/restore.dump

# Restore into an isolated temporary DB/container, then delete /tmp/restore.dump immediately!
rm -f /tmp/restore.dump
```

### Rollback Procedure
- **Frontend (Vercel):** Instant Rollback to previous Production deployment in **Vercel → Deployments**.
- **Backend API & Worker:**
  ```bash
  cd /opt/citytrader
  export IMAGE_TAG=<previous-good-sha>
  docker compose --env-file .env.production -f docker-compose.production.yml up -d --no-build api worker nginx
  curl -sf https://ACTUAL_API_DOMAIN/api/v1/ready
  ```
- **Database:** Migrations are additive; never run destructive down migrations on production data. Restore the encrypted pre-deploy backup into a new database only if corruption occurs.

---

## 11. Remaining Blockers & Pre-Deploy Sign-Off

1. **Oracle VPS & domain not yet provisioned:** Real `ACTUAL_API_DOMAIN` DNS, TLS cert, and Vercel `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` env vars must be set (and Vercel redeployed) — right now `https://citytrader-tradingsystem.vercel.app` is live **without** a production HTTPS backend wired in.
2. **ARM64 Docker runtime not yet executed:** Docker Desktop daemon is stopped on this `windows/amd64` workstation; native `linux/arm64` build + `/api/v1/health`, `/api/v1/ready`, auth, refresh cookies, Socket.IO, Postgres persistence, and BullMQ worker tests **must** run on the actual Oracle ARM64 VPS during Step 7–9.
3. **Production data & features:** Phases 5–7 Frontend routes (`/calendar`, `/notifications`, `/journal`, `/analytics`, `/signals`) remain placeholders; `GET /accounts/{id}/history` lacks `?symbol=`; `QuoteSnapshotDto` lacks 24h stats (`N/A`); `MARKET_DATA_PROVIDER` remains `MOCK` pending broker data redistribution authorization; upstream `METARPC` read-only status remains `NOT_VERIFIED`.
4. **GitHub repo visibility:** `City-Trader/citytrader_tradingsystem` is currently `isPrivate: false` (public).
5. **Cross-site cookie UX note:** Safari/ITP and strict browsers can block third-party `SameSite=None` cookies across `.vercel.app` ↔ custom API domain. For highest reliability in production, attach matching custom subdomains (`app.<your-domain>` on Vercel + `api.<your-domain>` on Oracle VPS) and switch to `REFRESH_COOKIE_SAME_SITE=lax`.
6. **Prisma seed helper on clean DB:** Since `tsx` is excluded from the production Docker stage, run `prisma migrate deploy` from the production image and (only if initializing an empty DB for the first time) execute reference seeding via a temporary one-shot `builder` image with `SEED_DEV_ACCOUNTS=false`.
