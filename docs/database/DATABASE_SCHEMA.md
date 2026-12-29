# Database Schema Architecture

## Overview

The Bui & Help Trading WebApp backend uses **PostgreSQL** with **Prisma ORM**.

Core database engineering guarantees:
- **Financial precision**: All prices, lot sizes, margins, balances, commissions, and P&L values use `Decimal` (PostgreSQL `NUMERIC`) — never IEEE-754 floating point.
- **Broker ticket ID preservation**: MT5 position, order, and deal tickets use `BigInt` (`BIGINT`), serialized as strings in JSON APIs to avoid JavaScript `Number.MAX_SAFE_INTEGER` precision loss.
- **UTC everywhere**: All timestamps are stored as UTC `TIMESTAMPTZ` / `TIMESTAMP(3)` UTC values; broker server session offsets are explicitly modeled on `BrokerServer`.
- **Composite candle uniqueness**: `Candle` enforces `UNIQUE(provider, broker_server_id, symbol, timeframe, open_time)` (mapped logically to `provider + brokerServer + symbol + timeframe + openTime`).
- **Explicit tenant isolation**: User-owned entities (`RefreshSession`, `IBVerification`, `BrokerAccount`, `PositionSnapshot`, `TradeAction`, `TradeActionItem`, `Notification`, `TelegramAccount`, `JournalEntry`) carry an explicit `userId` foreign key with indexed ownership queries.
- **Immutable audit trail**: `AuditLog` is append-only (no `updatedAt`, no mutation/delete routes).
- **Safe defaults**: `BrokerAccount.tradingEnabled` defaults to `false`; live trading is also gated by `SystemSetting` (`trading.live_enabled = false`) and environment flags.

## Entity Relationship Diagram

```mermaid
erDiagram
    User ||--o{ UserRole : has
    Role ||--o{ UserRole : assigned_to
    User ||--o{ RefreshSession : owns
    User ||--o{ IBVerification : submits
    User ||--o{ BrokerAccount : owns
    User ||--o{ PositionSnapshot : owns
    User ||--o{ TradeAction : initiates
    User ||--o{ TradeActionItem : owns
    User ||--o{ Notification : receives
    User ||--o| TelegramAccount : links
    User ||--o{ JournalEntry : writes
    User ||--o{ AuditLog : triggers

    BrokerServer ||--o{ BrokerAccount : hosts
    BrokerServer ||--o{ Symbol : lists
    BrokerServer ||--o{ Candle : supplies
    BrokerServer ||--o{ Signal : scopes
    BrokerServer ||--o{ PositionSnapshot : reports

    Symbol ||--o{ Candle : aggregates

    SignalStrategyVersion ||--o{ Signal : produces

    BrokerAccount ||--o{ PositionSnapshot : snapshots
    BrokerAccount ||--o{ TradeAction : targets
    BrokerAccount ||--o{ TradeActionItem : executes_on
    BrokerAccount ||--o{ JournalEntry : references

    TradeAction ||--o{ TradeActionItem : contains
```

## Model Summary (All 19 Required Models + Role Join)

| Model | Table | Purpose | Key Constraints & Indexes |
| --- | --- | --- | --- |
| `User` | `users` | Registered platform identity | Unique `email`; password stored only as Argon2id `passwordHash` |
| `Role` | `roles` | RBAC role catalog (`USER`, `IB_VERIFIED_MEMBER`, `ADMIN`, `SUPER_ADMIN`) | Unique `name` |
| `UserRole` | `user_roles` | Many-to-many role assignments (decoupled from broker trading permissions) | PK `(user_id, role_id)` |
| `RefreshSession` | `refresh_sessions` | Rotating refresh token sessions with reuse-detection family IDs | Unique `token_hash`; indexes `(user_id, revoked_at)`, `family_id`, `expires_at` |
| `IBVerification` | `ib_verifications` | Lirunex IB membership verification requests & admin/API review | Indexes `(user_id, status)`, `(mt5_account_id, broker_server_name)`, `status` |
| `BrokerServer` | `broker_servers` | Broker server catalog, timezone/DST rules, capabilities, environment | Unique `code`; index `(provider, environment)` |
| `BrokerAccount` | `broker_accounts` | Linked MT5 demo/live accounts with encrypted secrets & `tradingEnabled=false` | Unique `(user_id, broker_server_id, account_login)`; index `user_id` |
| `Symbol` | `symbols` | Broker-aware symbol specs (digits, tick size/value, contract, min/max/step lot, sessions) | Unique `(provider, broker_server_id, canonical_symbol)` and `(provider, broker_server_id, broker_symbol)` |
| `Candle` | `candles` | Historical and finalized OHLCV bars | Unique `(provider, broker_server_id, symbol, timeframe, open_time)`; query index `(symbol, timeframe, open_time DESC)` |
| `SignalStrategyVersion` | `signal_strategy_versions` | Versioned backend strategy definitions (inactive until owner approves rules) | Unique `(code, version)` |
| `Signal` | `signals` | Generated signals with PDH/PDL/MLP, zones, expiry, immutable status history | Unique `dedupe_key`; index `(symbol, status, created_at DESC)` |
| `PositionSnapshot` | `position_snapshots` | Read-model snapshots of MT5 open positions | Index `(user_id, broker_account_id, is_open)`, `(broker_account_id, position_ticket)` |
| `TradeAction` | `trade_actions` | Bulk/single trade previews, confirmations, idempotency, summary | Unique `preview_id`, unique `(user_id, broker_account_id, idempotency_key)` |
| `TradeActionItem` | `trade_action_items` | Per-ticket execution result and reconciliation status | Unique `(trade_action_id, position_ticket)`; index `(user_id, status)` |
| `EconomicEvent` | `economic_events` | Normalized economic calendar releases | Unique `(provider, external_event_id)`; index `(scheduled_at, impact)` |
| `Notification` | `notifications` | In-app, Telegram, and email alert delivery log | Unique `dedupe_key`; index `(user_id, status, created_at DESC)` |
| `TelegramAccount` | `telegram_accounts` | Linked Telegram identity and alert preferences | Unique `user_id`, unique `telegram_user_id` |
| `JournalEntry` | `journal_entries` | User daily trading journal with soft-delete support | Index `(user_id, entry_date DESC)` |
| `AuditLog` | `audit_logs` | Immutable security, verification, admin, and trading audit log | Indexes `(actor_user_id, created_at DESC)`, `(resource_type, resource_id)`, `correlation_id` |
| `SystemSetting` | `system_settings` | Runtime configuration flags (including emergency trading kill-switch) | PK `key` |

## Precision Rules

| Data Category | Prisma Type | PostgreSQL Type | Notes |
| --- | --- | --- | --- |
| Market prices (OHLC, bid/ask, SL/TP, PDH/PDL/MLP) | `Decimal` | `NUMERIC(18, 8)` | Supports FX (5 digits), XAUUSD (2–3 digits), crypto |
| Point / tick size / tick value | `Decimal` | `NUMERIC(18, 8)` | Retrieved from broker spec or labeled mock spec |
| Lot sizes / contract size | `Decimal` | `NUMERIC(12, 4)` / `NUMERIC(18, 4)` | Supports standard, mini, micro, and cent accounts |
| Account balances, equity, margin, P&L, spread cost | `Decimal` | `NUMERIC(18, 4)` | Supports USD and USC accounts safely |
| MT5 Ticket / Order / Deal IDs | `BigInt` | `BIGINT` | Serialized as JSON `string` across REST and WebSocket |
| Candle `openTime` / `closeTime` | `DateTime` | `TIMESTAMPTZ(3)` | Stored in UTC; REST/WS returns Unix seconds for Lightweight Charts |
| Tick `time_msc` | `BigInt` | `BIGINT` | Unix epoch milliseconds (UTC) |

## Retention & Partitioning Strategy (Phase 7 Production Plan)

- **Live ticks**: Kept in-memory / Redis only (never written per-tick to PostgreSQL).
- **Candles**: Configurable retention via `SystemSetting` (`market.retention_days`), defaulting to e.g.:
  - `M1`: 90 days
  - `M5` / `M15` / `M30`: 365 days
  - `H1` / `H4`: 3 years
  - `D1`: 10 years
- **PositionSnapshot**: Prune closed snapshots older than 90 days while retaining `TradeAction` / `TradeActionItem` / `AuditLog` per regulatory/compliance policy.
- **High-volume scaling path**: Partition `candles` and `audit_logs` by month/quarter (`open_time` / `created_at`) once row counts exceed tens of millions.

## Note on Candle `priceBasis`

Per project specification, the composite unique constraint on `Candle` is strictly:

```text
provider + brokerServerId + symbol + timeframe + openTime
```

The `priceBasis` column (`BID`, `ASK`, `LAST`) records which quote side built the bar. A single `(provider, brokerServerId)` feed must configure one canonical price basis (default `BID`, matching MT5 standard chart bars) so bars remain unambiguous and deterministic. If dual Bid/Ask candle storage is later needed on the same server, add `priceBasis` to the unique constraint via an explicit, coordinated migration.

## Migration & Seed Safety

- Migration SQL is stored under `packages/database/prisma/migrations/20261228000000_init/migration.sql`.
- Never run `prisma migrate reset` or destructive SQL against shared/production environments.
- `packages/database/prisma/seed.ts` is idempotent (`upsert`) and inserts only:
  - Standard RBAC roles (`USER`, `IB_VERIFIED_MEMBER`, `ADMIN`, `SUPER_ADMIN`)
  - Clearly labeled `MOCK-DEMO-01` broker server
  - `XAUUSD` mock symbol specification (`isMockSpec: true`)
  - Inactive placeholder `SignalStrategyVersion` (`requiresOwnerRules: true`, `isActive: false`)
  - Safe `SystemSetting` defaults (`trading.global_enabled: false`, `trading.live_enabled: false`, `market.active_provider: "MOCK"`)
  - No default plaintext admin passwords or fake real-money accounts.
