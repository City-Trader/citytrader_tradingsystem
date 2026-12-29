# Economic Calendar Architecture

## Overview

The **City Trader** Economic Calendar module (`Backend/api/src/economic-calendar/`) normalizes scheduled macroeconomic releases into PostgreSQL (`economic_events`) and publishes change events over Redis Pub/Sub (`calendar:events`) for the News Alert Engine.

## Provider Abstraction

- `MOCK` (`MockEconomicCalendarProvider`) — Default in local development and CI. Deterministic fixtures explicitly flagged `isSimulated: true`. Never presented as confirmed real-world releases.
- `MANUAL_IMPORT` (`ManualImportCalendarProvider`) — Authorized admin upsert endpoint (`POST /api/v1/economic-calendar/events/manual`) with audit logging.
- `TRADING_ECONOMICS` (`TradingEconomicsCalendarProvider`) — Official `https://api.tradingeconomics.com` adapter (hardcoded origin to prevent SSRF), numeric `Importance` mapping (`1` = `LOW`, `2` = `MEDIUM`, `3` = `HIGH`, else `UNKNOWN`), empty values normalized to `null` (never fabricated zeros), 260-char URL guard, request timeout via `AbortController`, and HTTP `429` handling. Fails honestly with `503 PROVIDER_NOT_CONFIGURED` if `TRADING_ECONOMICS_API_KEY` is missing.

## Deduplication & Versioning

- Composite unique key: `(provider, external_event_id)`.
- Every change to `scheduledAt`, `status`, `actual`, `forecast`, `previous`, or `revisedPrevious` increments `version` and triggers alert reconciliation.
- Cached events remain readable when an external provider fails; `GET /api/v1/economic-calendar/status` reports `STALE` or `DEGRADED`.

## REST Endpoints

- `GET /api/v1/economic-calendar/events`
- `GET /api/v1/economic-calendar/upcoming` (declared before `:id`)
- `GET /api/v1/economic-calendar/status`
- `GET /api/v1/economic-calendar/events/:id`
- `POST /api/v1/economic-calendar/events/manual` (`calendar:admin`)
- `POST /api/v1/economic-calendar/sync` (`calendar:admin`)
