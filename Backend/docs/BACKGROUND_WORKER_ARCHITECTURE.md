# Background Worker Architecture (BullMQ)

## Overview

Phase 6 introduces `Backend/api/src/jobs/` powered by **BullMQ `6.9.4`** over **Redis 7**, plus a standalone worker process (`Backend/api/src/worker.ts`).

## Isolated Redis Connections

- Producer connection (`maxRetriesPerRequest: null`, `enableReadyCheck: false`) is isolated from ordinary cache/quote/PubSub connections in `RedisBusService`.
- Each worker uses its own dedicated blocking `ioredis` connection.
- Redis eviction policy in production **must** be `noeviction` so queued job state is never silently dropped.

## Approved Queues

- `calendar-sync` (default scheduler: 15 min)
- `calendar-backfill`
- `news-alerts` (default scheduler: 1 min)
- `notification-delivery`
- `telegram-delivery`
- `vip-membership-reconcile` (default scheduler: 15 min)
- `journal-import`
- `analytics-recalculate`

## Idempotency & Runtime

- Recurring schedules use BullMQ `upsertJobScheduler` (idempotent across multi-instance deploys).
- Delivery is **at-least-once**; all processors are idempotent using deterministic `jobId` keys and DB uniqueness constraints.
- Exponential backoff with bounded retries (`attempts: 3`).
- Local development and CI memory E2E runs automatically use the deterministic in-memory queue fallback when `CACHE_DRIVER=memory`.
- Run standalone workers with `pnpm worker:dev` or `pnpm worker:start` (or `docker compose --profile worker up -d worker`).
- **Hosting note:** Background workers require a persistent runtime (VPS / Railway / Render) — do **not** deploy workers on Vercel serverless functions.

## Admin Monitoring Endpoints

- `GET /api/v1/admin/jobs/status` (`jobs:admin`)
- `GET /api/v1/admin/jobs/failed` (`jobs:admin`)
- `POST /api/v1/admin/jobs/:id/retry` (`jobs:admin`)
- `POST /api/v1/admin/jobs/:queue/pause` (`jobs:admin`)
- `POST /api/v1/admin/jobs/:queue/resume` (`jobs:admin`)
