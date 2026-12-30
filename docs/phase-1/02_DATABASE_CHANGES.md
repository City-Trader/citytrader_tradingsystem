# 02 — Database Changes (Strictly Additive)

- **Schema:** `database/prisma/schema.prisma`
- **Migration:** `database/prisma/migrations/20261230180000_phase1_ea_demo_bridge/migration.sql`
- **Production DB Status:** **NOT applied** (migrations are additive SQL only; deploy only after explicit review & backup).

## Enum Additions

- `MarketDataProviderType`: added `EA_BRIDGE`.
- New enums: `AccountConnectionMethod`, `Mt5AccountMode`, `EaCommandType`, `EaExecutionStatus`.

## Existing Table Extended (`broker_accounts`)

- `last_margin_level DECIMAL(18,4)` (nullable) — fixes Phase 0 in-memory Map gap (`ISS-07`).
- `last_pending_order_count INTEGER` (nullable) — fixes Phase 0 in-memory Map gap (`ISS-07`).
- `connection_method AccountConnectionMethod NOT NULL DEFAULT 'SINGLETON_PROVIDER'`.

## New Additive Tables (9)

1. `account_connections` — 1:1 with `broker_accounts`, stores `broker_symbol`, `mt5_trade_mode`, `demo_verified_at`, `connected`, heartbeat/sync timestamps, `symbol_spec_json`, `last_bid/ask/spread_points`, `demo_execution_authorized`.
2. `ea_enrollment_tokens` — single-use short-lived hashed enrollment tokens (`token_hash` unique, `consumed_at`, `expires_at`).
3. `ea_connector_tokens` — account-scoped hashed EA tokens + AES-256-GCM encrypted `signing_secret_encrypted`, `scopes`, `expires_at`, `revoked_at`.
4. `ea_nonce_receipts` — composite PK `(token_id, nonce)` durable replay protection.
5. `account_execution_locks` — unique `broker_account_id`, `owner_token`, `expires_at` stale-lock recovery.
6. `trading_risk_limits` — conservative Demo defaults (`0.01` default, `0.10` max, `3` positions, `3` pending, `require_stop_loss=true`, `per_account_emergency_stop`).
7. `ea_execution_requests` — unified command & reconciliation table (`ea_command_id` unique, `@@unique([user_id, broker_account_id, idempotency_key])`, BigInt tickets).
8. `ea_execution_events` — immutable lifecycle audit rows per command.
9. `account_pending_orders` & `account_sync_cursors` — synced pending orders and incremental deal history cursors.

```mermaid
erDiagram
  BROKER_ACCOUNT ||--o| ACCOUNT_CONNECTION : has
  BROKER_ACCOUNT ||--o{ EA_CONNECTOR_TOKEN : issues
  EA_CONNECTOR_TOKEN ||--o{ EA_NONCE_RECEIPT : guards
  BROKER_ACCOUNT ||--o| ACCOUNT_EXECUTION_LOCK : locks
  BROKER_ACCOUNT ||--o| TRADING_RISK_LIMIT : enforces
  BROKER_ACCOUNT ||--o{ EA_EXECUTION_REQUEST : executes
  EA_EXECUTION_REQUEST ||--o{ EA_EXECUTION_EVENT : logs
  BROKER_ACCOUNT ||--o{ ACCOUNT_PENDING_ORDER : tracks
  BROKER_ACCOUNT ||--o{ ACCOUNT_SYNC_CURSOR : tracks
```
