# WebSocket Protocol Specification (Socket.IO)

**Transport:** Socket.IO v4 (`path: /socket.io`, WebSocket preferred with polling fallback).  
**Base URL:** Same host/port as REST API (e.g. `http://localhost:4000` in dev, `https://api.example.com` in prod).

## Namespaces

| Namespace | Auth Requirement | Phase Status |
| --- | --- | --- |
| `/market` | JWT via `auth.token` or `Authorization: Bearer <jwt>`. In non-production only, `MARKET_WS_PUBLIC_MOCK=true` allows anonymous mock chart access for frontend MVP integration. | **Active (Phase 2)** |
| `/account` | **Mandatory JWT** (even in dev) | Auth gate live; account streams planned (Phase 5) |
| `/signals` | **Mandatory JWT + verified email + `IB_VERIFIED_MEMBER` (or `ADMIN`/`SUPER_ADMIN`)** | **Active (Phase 4)** — transactional outbox + replay + live revocation |
| `/notifications` | **Mandatory JWT** (even in dev) | Auth gate live; alert streams planned (Phase 6) |

> **Auth Rejection Contract (Phase 3 Hardened):** Every JWT passed via `auth: { token }` or `Authorization: Bearer <jwt>` is verified against HS256 signature, `issuer`, `audience`, `expiration`, `sub`, `sid`, `jti`, `tv` **AND** checked live against active non-revoked session state and `User.status === 'ACTIVE'`. Missing/invalid/expired/revoked tokens are rejected at handshake with `connect_error` (`err.data.code` is `UNAUTHORIZED`, `SESSION_REVOKED`, `ACCOUNT_DISABLED`, `EMAIL_VERIFICATION_REQUIRED`, or `IB_VERIFICATION_REQUIRED`).
>
> **Live Session & Membership Revocation:** When a user logs out, revokes a session, resets/changes password, or loses `IB_VERIFIED` status (under `MARKET_ACCESS_POLICY=IB_VERIFIED`), the backend publishes on `auth:session-events` (Redis Pub/Sub) and disconnects matching sockets immediately with `market:error`. Clients should refresh their access token via `POST /api/v1/auth/refresh` and reconnect with the fresh token.

## Connection States

```text
MOCK | CONNECTING | LIVE | DELAYED | STALE | DISCONNECTED | UNCONFIGURED | MARKET_CLOSED
```

- `MOCK`: Simulated development feed (`isSimulated: true`). Frontend must display a visible "SIMULATED / MOCK" badge.
- `CONNECTING`: Authenticated provider session is establishing or waiting for its first validated fresh quote. Never display as `LIVE`.
- `LIVE`: Authorized real-time non-simulated broker feed within freshness SLA.
- `DELAYED`: Feed connected but quote age exceeds delay threshold.
- `STALE`: Quote age exceeds stale threshold; trading actions must be disabled.
- `DISCONNECTED`: Upstream feed lost. Never display as `LIVE`.
- `UNCONFIGURED`: Selected provider lacks credentials, approval, or SDK license clearance (e.g., `METARPC` while pending `LICENSE` review). Never silently falls back to `MOCK`.
- `MARKET_CLOSED`: Normal weekend or daily break; no candles are fabricated.

---

## `/market` Events

### Client → Server

#### `market:subscribe`

Subscribes the client to room `market:{SYMBOL}:{TIMEFRAME}` (quotes + candle updates).

Request:

```json
{
  "symbol": "XAUUSD",
  "timeframe": "M5",
  "lastSequence": 10
}
```

Acknowledgement:

```json
{
  "ok": true,
  "subscriptionKey": "XAUUSD:M5",
  "symbol": "XAUUSD",
  "timeframe": "M5",
  "source": "MOCK",
  "isSimulated": true,
  "connectionState": "MOCK",
  "marketStatus": "OPEN",
  "priceBasis": "BID",
  "latestSequence": 12,
  "snapshotRequired": false,
  "latestQuote": {
    "symbol": "XAUUSD",
    "bid": 3635.99,
    "ask": 3636.29,
    "spread": 0.3,
    "time_msc": 1760000100123,
    "source": "MOCK",
    "marketStatus": "OPEN"
  },
  "latestCandle": {
    "time": 1760000100,
    "open": 3635.4,
    "high": 3637.0,
    "low": 3634.9,
    "close": 3636.29,
    "volume": 15,
    "isClosed": false
  },
  "replayedEvents": []
}
```

- If `lastSequence` is older than the replay buffer (or from a prior server epoch), `snapshotRequired: true` is returned so the client reloads via `GET /api/v1/candles`.
- Subscription limit (`WS_MAX_SUBSCRIPTIONS_PER_CLIENT`, default `10`) is enforced; exceeding returns `{ ok: false, error: { code: "SUBSCRIPTION_LIMIT_EXCEEDED", message: "..." } }`.

#### `market:unsubscribe`

Request: `{ "symbol": "XAUUSD", "timeframe": "M5" }`  
Ack: `{ "ok": true, "subscriptionKey": "XAUUSD:M5" }`

#### `market:sync`

Explicit recovery request after reconnect or tab wake.

Request:

```json
{
  "symbol": "XAUUSD",
  "timeframe": "M5",
  "sinceSequence": 12,
  "sinceCandleTime": 1760000100
}
```

Ack:

```json
{
  "ok": true,
  "symbol": "XAUUSD",
  "timeframe": "M5",
  "latestSequence": 18,
  "snapshotRequired": false,
  "connectionState": "MOCK",
  "marketStatus": "OPEN",
  "source": "MOCK",
  "isSimulated": true,
  "events": [],
  "missedCandles": [],
  "latestCandle": {
    "time": 1760000100,
    "open": 3635.4,
    "high": 3637.0,
    "low": 3634.9,
    "close": 3636.5,
    "volume": 24,
    "isClosed": false
  }
}
```

#### `market:heartbeat`

Request: `{ "clientTimeMsc": 1760000100000 }`  
Ack: `{ "ok": true, "serverTimeMsc": 1760000100005, "connectionState": "MOCK", "marketStatus": "OPEN", "source": "MOCK", "activeSubscriptions": 1 }`

---

### Server → Client

#### `market:quote`

```json
{
  "symbol": "XAUUSD",
  "brokerSymbol": "XAUUSD",
  "brokerServer": "MOCK-DEMO-01",
  "bid": 3635.99,
  "ask": 3636.29,
  "spread": 0.3,
  "digits": 2,
  "time_msc": 1760000100123,
  "source": "MOCK",
  "marketStatus": "OPEN",
  "connectionState": "MOCK",
  "isSimulated": true,
  "sequence": 12
}
```

#### `market:candle`

```json
{
  "symbol": "XAUUSD",
  "timeframe": "M5",
  "sequence": 12,
  "isClosed": false,
  "source": "MOCK",
  "marketStatus": "OPEN",
  "connectionState": "MOCK",
  "isSimulated": true,
  "priceBasis": "BID",
  "candle": {
    "time": 1760000100,
    "open": 3635.4,
    "high": 3637.0,
    "low": 3634.9,
    "close": 3636.29,
    "volume": 15,
    "isClosed": false
  }
}
```

#### `market:status`

Broadcast on connection state changes (and sent immediately upon connection).

```json
{
  "provider": "MOCK",
  "brokerServer": "MOCK-DEMO-01",
  "connectionState": "MOCK",
  "marketStatus": "OPEN",
  "isSimulated": true,
  "quoteAgeMs": 120,
  "feedLatencyMs": 1.2,
  "serverEpoch": "epoch-uuid",
  "updatedAt": "2026-12-28T12:00:00.000Z",
  "message": "Simulated mock feed active (not real broker prices)."
}
```

#### `market:error`

```json
{
  "code": "INVALID_SYMBOL",
  "message": "Symbol EURUSD is not enabled on this server."
}
```

## `/market` Key Levels Event (`market:key-levels`)

Emitted to the symbol room `market:quote:{SYMBOL}` **only** when a key-level fingerprint changes (`SESSION_ROLLOVER`, `NEW_HIGH`, `NEW_LOW`, `RECONCILIATION`, or `STATUS_CHANGE`):

```json
{
  "reason": "NEW_HIGH",
  "keyLevels": { "symbol": "XAUUSD", "source": "MOCK", "isSimulated": true, "dataStatus": "COMPLETE", "levels": [] }
}
```

## `/signals` Namespace Events (Phase 4 — Active)

- **Client → Server:**
  - `signals:subscribe` `{ symbol, timeframe?, strategyId?, lastSequence? }` → ack `{ ok, subscriptionKey, serverEpoch, latestSequence, snapshotRequired, isSimulated, activeSignals, replayedEvents }`
  - `signals:unsubscribe` `{ symbol, timeframe?, strategyId? }`
  - `signals:sync` `{ symbol, timeframe?, strategyId?, sinceSequence? }` → durable outbox replay
  - `signals:heartbeat` → `{ ok, serverTimeMsc, latestSequence, activeSubscriptions }`
- **Server → Client:**
  - `namespace:status` `{ namespace: "/signals", active: true, plannedPhase: "Phase 4" }`
  - `signals:status` `{ active: true, provider, isSimulated, serverEpoch, latestSequence, updatedAt }`
  - `signals:created` / `signals:updated` / `signals:cancelled` / `signals:expired` `{ type, eventId, sequence, cursor, source, isSimulated, fromStatus, toStatus, reason, signal, emittedAt }`
  - `signals:error` `{ code, message }` (emitted on revocation prior to disconnect)
- **Live Revocation:** Disconnecting sockets immediately on session revocation **or** `IB_VERIFICATION_REVOKED` (non-admins) across Redis Pub/Sub `auth:session-events`.

## Backpressure & Reconnection Rules

1. **Slow-client protection**: Server tracks outbound socket buffer pressure (`transport.socket.bufferedAmount` / send queue); if a client falls behind beyond `WS_SLOW_CLIENT_MAX_BUFFERED_BYTES` (default 256 KB), transient quote frames are dropped for that client while keeping candle status/finalized bars recoverable via `market:sync`.
2. **Sequence deduplication**: Clients must ignore any `market:candle` / `market:quote` with `sequence <= lastProcessedSequence` for that room/feed, or if `serverEpoch` changes, reset local sequence tracking and reload REST snapshot.
3. **Reconnect algorithm**:
   - On `disconnect`, immediately set UI badge to `DISCONNECTED` (never leave `LIVE` showing).
   - On `connect` (after Socket.IO exponential backoff reconnect), re-emit `market:subscribe` with `lastSequence`.
   - If `snapshotRequired === true`, fetch `GET /api/v1/candles?symbol=...&tf=...&limit=500`, call `series.setData(...)`, then continue applying `market:candle` via `series.update(...)`.
   - Otherwise replay `replayedEvents` in ascending `sequence` order and resume live updates.

## `/account` Namespace Events (Phase 5 — Active, Private Per-Account Rooms)

- **Authentication:** Requires valid JWT + active session via `auth: { token }`.
- **Authorization:** `account:subscribe` verifies ownership (`AccountsService.getOwned`). Cross-tenant subscriptions are rejected with `{ ok: false, error: { code: "ACCOUNT_NOT_FOUND", message: "Broker account not found." } }`.
- **Client → Server:**
  - `account:subscribe` `{ accountId }` → ack `{ ok, subscriptionKey, accountId, serverEpoch, latestSequence, isSimulated, account, positions }`
  - `account:unsubscribe` `{ accountId }`
  - `account:sync` `{ accountId }` → triggers provider sync and returns refreshed snapshot
  - `account:heartbeat` → `{ ok, serverTimeMsc, latestSequence, activeSubscriptions }`
- **Server → Client:**
  - `namespace:status` `{ namespace: "/account", active: true, plannedPhase: "Phase 5" }`
  - `account:status` `{ active: true, globalTradingEnabled, liveTradingEnabled, isSimulated, serverEpoch, latestSequence, updatedAt }`
  - `account:updated` / `account:positions` / `account:trade-action` / `account:deleted` `{ type, accountId, userId, sequence, isSimulated, emittedAt, account?, positions?, tradeAction? }`
  - `account:error` `{ code, message }` (emitted on session revocation prior to disconnect)
- **Room Isolation & Revocation:** Events emit strictly to `account:<accountId>` over Redis/memory `account:events`. Deleting an account forces subscribed sockets out of the room immediately; session revocation disconnects matching sockets via `auth:session-events`.

## `/notifications` Namespace Events (Phase 6 — Active, Private Per-User Rooms)

- **Authentication:** Strict JWT + live DB session + `tokenVersion` verification (`WsAuthService`).
- **Room Isolation:** Server joins `user:<userId>` derived solely from the verified session (client-supplied user IDs are ignored).
- **Client → Server:**
  - `notifications:sync` `{ sinceSequence?, limit? }` (`limit` capped at `100`) → `{ ok, latestSequence, unreadCount, events }`
  - `notifications:heartbeat` `{ clientTimeMsc? }` → `{ ok, serverTimeMsc, clientTimeMsc }`
- **Server → Client:**
  - `namespace:status` `{ namespace: "/notifications", active: true, plannedPhase: "Phase 6" }`
  - `notifications:created`, `notifications:updated`, `notifications:unread-count`
  - `news:upcoming`, `news:released`
  - `membership:updated`
  - `system:status`
- **Revocation:** Session revocation disconnects matching sockets immediately via `auth:session-events`.
- **VIP Membership & IB Change:** `/market` no longer requires IB verification (verified email suffices under the legacy `IB_VERIFIED` policy alias) and ignores `IB_VERIFICATION_REVOKED`. `/signals` now requires verified email + independent `VIP_MEMBER` role (or `ADMIN`/`SUPER_ADMIN`), returning `VIP_MEMBERSHIP_REQUIRED` on denial and disconnecting immediately on `VIP_MEMBERSHIP_REVOKED`. `/notifications` emits `membership:updated` on `VIP_MEMBERSHIP_APPROVED` / `VIP_MEMBERSHIP_REVOKED`.
