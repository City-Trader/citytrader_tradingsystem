# Signal Engine Architecture (Phase 4)

## 1. End-to-End Pipeline

Phase 4 consumes the **existing** Phase 2 normalized market data pipeline without creating a second broker connection:

```text
MarketDataProvider (MOCK default)
    ↓
TickNormalizer → CandleAggregator
    ↓
Redis / Memory Event Bus (MARKET_CHANNELS.candle, MARKET_CHANNELS.status)
    ↓
KeyLevelsService (PDH / PDL / MLP + market:key-levels on change)
    ↓
IndicatorsService (Closed-bar SMA, EMA, ATR, RSI, Rolling H/L)
    ↓
StrategyExecutorService (CANDLE_CLOSE default; rejects STALE/DISCONNECTED)
    ↓
SignalValidationService (BUY/SELL TP/SL geometry + tick-size alignment)
    ↓
PostgreSQL Transaction (Signal + SignalLifecycleEvent + SignalOutboxEvent)
    ↓
SignalStreamService (outbox poller + replay cursor + Redis Pub/Sub `signals:events`)
    ↓
REST `/api/v1/signals` + Socket.IO `/signals` (JWT + Verified IB / Admin)
```

## 2. Isolation & Multi-Replica Safety

- Every series, cache key, signal, and outbox row is isolated by `(provider, brokerServer, symbol, timeframe, priceBasis, strategyVersion)`.
- Duplicate signal creation is prevented by a database unique constraint on `Signal.dedupeKey` (`strategyCode@version:symbol:timeframe:candleTime:direction`).
- Conflicting lifecycle transitions across replicas are blocked by optimistic concurrency (`version` + `status` in `updateMany`) plus `UNIQUE(signal_id, source_event_id, to_status)` on `signal_lifecycle_events`.
- Redis Pub/Sub is **not** treated as a durable event store: `signal_outbox_events` provides durable transactional publication, retry tracking (`publishAttempts`, `lastError`), restart recovery, and ordered replay cursors (`sequence`).

## 3. Dual Driver Support & Safety Controls

- Production default: `PrismaStrategyRepository`, `PrismaSignalRepository`, `RedisBusService`.
- Offline dev/test only: `MemoryStrategyRepository`, `MemorySignalRepository`, `MemoryBusService` (forbidden when `NODE_ENV=production`).
- Safety flags strictly preserved: `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `entitlements.tradeExecution=false`.
- Phase 4 is strictly analytical — it never places, modifies, or closes MT5 orders.
