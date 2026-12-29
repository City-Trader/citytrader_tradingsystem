# Trading Journal Specification

## Overview

The Trading Journal module (`Backend/api/src/journal/`) tracks closed manual trades, validated CSV imports, and future authorized read-only broker history imports (`journal_entries`, `journal_import_jobs`, `journal_import_items`).

## Entry Sources

- `MANUAL` — User-created entries (financial fields editable by owner).
- `CSV_IMPORT` — Two-step preview/confirm import; imported financial fields are immutable during `PATCH` annotations.
- `MOCK_ACCOUNT` — Clearly flagged simulated entries (`isSimulated: true`).
- `AUTHORIZED_BROKER_HISTORY` — Unavailable until an authorized broker history provider is verified (`POST /api/v1/journal/import/broker-history` returns `503 BROKER_HISTORY_NOT_AVAILABLE`). Never fabricates records from `PositionSnapshot`.

## CSV Import & Export Security

- Maximum payload size: `JOURNAL_CSV_MAX_BYTES` (default `1 MB`).
- Maximum row count: `JOURNAL_CSV_MAX_ROWS` (default `500`).
- Required columns: `symbol`, `direction` (`BUY`/`SELL`), `closedAt` (ISO timestamp).
- Deduplication: `(user_id, provider, external_trade_id)` unique constraint + in-file check + idempotent job confirmation.
- Export (`GET /api/v1/journal/export`): neutralizes spreadsheet formula injection (CWE-1236) via `sanitizeCsvCell` (prefixes leading `=`, `+`, `-`, `@`, tab, CR with `'`).

## Ownership & Isolation

- Strict `userId` scoping on every read/update/archive/import-job lookup (`404 JOURNAL_ENTRY_NOT_FOUND` on cross-tenant access).
- `brokerAccountId` ownership is verified through `AccountsService.getOwned()`.
