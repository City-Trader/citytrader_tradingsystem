# Signal Lifecycle & Durability Specification

## 1. Allowed State Machine

```text
PENDING
  ├── ACTIVE
  │    ├── TP1_HIT
  │    │    ├── TP2_HIT    (terminal)
  │    │    ├── SL_HIT     (terminal)
  │    │    ├── EXPIRED    (terminal)
  │    │    └── CANCELLED  (terminal)
  │    ├── SL_HIT          (terminal)
  │    ├── EXPIRED         (terminal)
  │    └── CANCELLED       (terminal)
  ├── EXPIRED              (terminal)
  └── CANCELLED            (terminal)
```

Terminal states (`TP2_HIT`, `SL_HIT`, `EXPIRED`, `CANCELLED`) reject all further transitions with HTTP `409 INVALID_SIGNAL_TRANSITION`.

## 2. TP/SL Geometry Validation (`validateSignalGeometry`)

- **BUY:** `SL < Entry < TP1` and (when provided) `TP1 < TP2`.
- **SELL:** `TP1 < Entry < SL` and (when provided) `TP2 < TP1`.
- Optional entry zones require `0 < entryLow <= entry <= entryHigh`.
- Every price must align to `symbol.tickSize` (`price mod tickSize === 0`).

## 3. OHLC Trigger & Ambiguous Outcome Policy (`evaluateOhlcTriggerOutcome`)

- Signals are analytical observations, **not** executed MT5 fills.
- If a single OHLC bar touches **both** SL and TP1/TP2 without finer tick/sub-bar data, the engine returns `'AMBIGUOUS'` — it never invents an event order or reports ambiguous outcomes as TP wins.

## 4. Transactional Outbox & Optimistic Concurrency

- `Signal`, `SignalLifecycleEvent`, and `SignalOutboxEvent` are committed inside a single PostgreSQL transaction.
- Concurrent workers compete via `WHERE id = ? AND version = ? AND status = ?`; losing workers fail safely with `INVALID_SIGNAL_TRANSITION`.
- Idempotency keys: `Signal.dedupeKey` (`@unique`) and `UNIQUE(signal_id, source_event_id, to_status)` on `signal_lifecycle_events`.
- `SignalStreamService` uses **at-least-once delivery with idempotent consumers** (never falsely claiming exactly-once). It drains unpublished `signal_outbox_events` (`publishAttempts < 10`), logs an `error` alert when a poison event hits the dead-letter cap so unrelated events are never head-of-line blocked, and replays durably from PostgreSQL via `getMaxOutboxSequence()` so reconnect cursors survive server restarts.
- Recommended retention policy: retain `signal_outbox_events` published rows for 30 days (adjustable per compliance) and `signal_lifecycle_events` permanently as immutable audit history.
