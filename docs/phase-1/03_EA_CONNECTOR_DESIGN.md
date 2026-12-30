# 03 — MQL5 EA Connector Design

Location: `MT5/CityTraderConnector/`

## Modular File Structure

- `CityTraderConnector.mq5` — `OnInit()`, `OnDeinit()`, `OnTimer()`, `OnTradeTransaction()`, exponential backoff.
- `Include/Security.mqh` — RFC 2104 **HMAC-SHA256** using native MT5 `CryptEncode(CRYPT_HASH_SHA256, ...)` matching backend `ea-crypto.util.ts`.
- `Include/JsonSerializer.mqh` — Safe JSON escaping, UTC ISO-8601 formatter, field extraction.
- `Include/AccountInfo.mqh` — Reads `ACCOUNT_TRADE_MODE`, login, server, currency, balance, equity, margin, free margin, margin level, leverage.
- `Include/SymbolSpecification.mqh` — Reads broker XAUUSD spec (`digits`, `point`, `tickSize`, `tickValue`, `minVolume`, `maxVolume`, `volumeStep`, `stopsLevel`, `freezeLevel`, `contractSize`, `tradeMode`, `executionMode`, `fillingMode`).
- `Include/PositionManager.mqh` & `Include/PendingOrderManager.mqh` — Serialize open positions and active pending orders with string tickets.
- `Include/ConnectionManager.mqh` — Signed `WebRequest()` HTTPS transport with error `4014`/`4060` diagnostics.
- `Include/Authentication.mqh` — Single-use enrollment completion (`/api/v1/ea-bridge/enroll/complete`).
- `Include/Heartbeat.mqh` — Periodic heartbeat + full snapshot sync.
- `Include/OrderExecutor.mqh` — Native `OrderSend()` executor supporting market BUY/SELL, pending orders (`BUY_LIMIT`, `SELL_LIMIT`, `BUY_STOP`, `SELL_STOP`, `BUY_STOP_LIMIT`, `SELL_STOP_LIMIT`), modify SL/TP, modify/cancel pending, full/partial close.
- `Include/TradeEventReporter.mqh` — Sends command ack & broker execution result (`retcode`, `order`, `deal`, `position`, `price`, `remainingVolume`).
- `Include/Reconciliation.mqh` — Local ring cache preventing duplicate execution of repeated commands.
- `Include/CommandPolling.mqh` — Polls, marks seen, acks, executes, reports, and triggers immediate resync.

```mermaid
sequenceDiagram
  participant User as Trader (Web)
  participant API as City Trader API
  participant EA as CityTraderConnector.mq5
  participant MT5 as Broker MT5 Demo Server
  User->>API: POST /api/v1/ea/enrollments
  API-->>User: Single-use enrollmentToken (shown once)
  User->>EA: Enter token + InpBrokerSymbol
  EA->>EA: Verify ACCOUNT_TRADE_MODE == DEMO
  EA->>API: POST /api/v1/ea-bridge/enroll/complete
  API-->>EA: Account-scoped eaToken + signingSecret
  loop Timer
    EA->>API: POST /heartbeat (HMAC + Nonce)
    EA->>API: POST /sync (balances, positions, pending, XAUUSD spec)
    EA->>API: GET /commands/poll
    opt Command queued
      EA->>API: POST /commands/:id/ack
      EA->>MT5: OrderSend (DEMO guard rechecked)
      MT5-->>EA: MqlTradeResult (retcode, tickets)
      EA->>API: POST /commands/:id/result
      EA->>API: POST /sync
    end
  end
```
