# Deployment, Docker & Backup Guide

## Hosting Options (Backend Kept Provider-Configurable)

The Next.js frontend (`bui-help-frontend`) deploys to **Vercel**. The NestJS backend (`bui-help-backend`) MUST deploy to persistent hosting that supports long-running Node.js/Docker processes, Socket.IO WebSockets, PostgreSQL, Redis, and BullMQ workers — **never** short-lived Vercel serverless functions.

| Host | Best For | Key Notes |
| --- | --- | --- |
| **Linux VPS (Docker + Nginx)** *(Recommended Production)* | Full infrastructure control, persistent WS, cost predictability | Run `Backend/api` (production target), PostgreSQL, Redis, and Nginx TLS/WSS |
| **Railway** | Fast MVP & Development/Staging | Easy Docker deploy + managed Postgres/Redis + WebSocket support |
| **Render** | Managed Backend Deployment | Web Service (Docker) + managed Postgres/Redis + auto-restarts |
| **Windows VPS** *(Optional)* | Dedicated MT5 Terminal + Python Bridge (`apps/mt5-bridge`) | Use only if Lirunex approves bridge-based feed/execution |

## Three Deployment Environments

Use completely isolated databases, Redis instances, JWT/encryption secrets, CORS allowlists, and trading permissions per environment:

| Environment | Template | Notes |
| --- | --- | --- |
| **Development** | `.env.example` | Local Docker or dev-only memory mode; `MOCK` feed; Swagger enabled |
| **Staging** | `.env.staging.example` | Matches prod drivers (`prisma`/`redis`); preview Vercel regex; `LIVE_TRADING_ENABLED=false` |
| **Production** | `.env.production.example` | Hardened prod checks enforced; Swagger off; strict exact `CORS_ORIGINS`; `LIVE_TRADING_ENABLED=false` until approved |

## Prerequisites

- Docker Desktop / Docker Engine 24+ with Docker Compose v2
- Node.js 22+ LTS & `pnpm` 10+ (for host-side development)
- TLS certificates (production only, e.g., Certbot / managed ingress)

## 1. Local Development (Docker Compose — Recommended)

```bash
cp .env.example .env
# Edit .env placeholders if needed (keep MARKET_DATA_PROVIDER=MOCK locally)

docker compose up -d postgres redis
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Or run the entire dev stack inside Docker:

```bash
docker compose up --build
```

Verify:

- `GET http://localhost:4000/api/v1/health`
- `GET http://localhost:4000/api/v1/ready`
- Swagger UI: `http://localhost:4000/api/docs`

## 2. Host-Side MVP Without Docker/PostgreSQL/Redis (Non-Production Only)

On developer workstations lacking Docker/PostgreSQL/Redis, you can explicitly opt into non-production in-memory drivers:

```powershell
$env:NODE_ENV="development"
$env:MARKET_STORE_DRIVER="memory"
$env:CACHE_DRIVER="memory"
$env:MARKET_DATA_PROVIDER="MOCK"
$env:MARKET_WS_PUBLIC_MOCK="true"
pnpm build
pnpm start
```

> **Production Guardrail:** `NODE_ENV=production` refuses startup if `MARKET_STORE_DRIVER=memory`, `CACHE_DRIVER=memory`, or `MARKET_WS_PUBLIC_MOCK=true`.

## 3. Production Build & Nginx

```bash
docker build -f Backend/api/Dockerfile --target production -t buihelp-api:latest .
```

Place `nginx/nginx.conf` behind TLS termination with:

- HTTPS / WSS enforced (`TLSv1.2+`, HSTS)
- `proxy_read_timeout 75s` and `Upgrade` headers on `/socket.io/`
- `/api/v1/metrics` restricted to private VPC / monitoring subnets
- Strong injected secrets via secret manager / orchestrator (never bake `.env` into Docker images)

## 4. Database Migrations

```bash
# Inspect SQL before applying
pnpm --filter @bui-help/database db:validate

# Safe production/staging migration (never use migrate reset!)
pnpm db:migrate
```

## 5. PostgreSQL Backup & Recovery Procedure

### Logical Backup

```bash
mkdir -p backups
pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" > "backups/buihelp_$(date -u +%Y%m%dT%H%M%SZ).dump"
```

### Restore Verification (Staging / Recovery Drill)

```bash
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$TARGET_DATABASE_URL" backups/<file>.dump
```

Schedule daily automated backups with off-host encrypted storage (S3/GCS), 30-day retention, and quarterly restore drills.

## 6. Optional MT5 Python Bridge (`apps/mt5-bridge`)

If Lirunex approves a dedicated authorized MT5 terminal feed/bridge:

- Provision a hardened Windows Server VPS (restricted inbound firewall, outbound TLS only).
- Communicate with NestJS exclusively over mTLS or HMAC-signed HTTPS/WSS.
- Keep NestJS as the sole source of truth for auth, RBAC, audit logging, and client fan-out.
