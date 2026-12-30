# City Trader — Frontend WebSocket Mapping (Socket.IO v4)

Base URL: `NEXT_PUBLIC_WS_URL` (`http://localhost:4000`). Transport: `transports: ['websocket']`. Shared helper: `Frontend/src/lib/ws.ts` (`createAppSocket`).

> **Unused Gateway Note:** `Backend/api/src/websocket/private-namespaces.gateway.ts` is **not** registered in `WebsocketModule` and should be ignored. Active gateways are `MarketGateway`, `AccountGateway`, `SignalsGateway`, and `NotificationsGateway`.

## 1. Namespace Matrix

| Namespace | Gateway File | Authentication | Entitlement / Gate |
| --- | --- | --- | --- |
| `/market` | `market.gateway.ts` | Bearer JWT in `auth.token` (or anonymous only if `MARKET_ACCESS_POLICY=PUBLIC_MOCK` + `MARKET_WS_PUBLIC_MOCK=true` non-prod) | Policy-checked in `WsAuthService.authenticateMarketSocket` |
| `/account` | `account.gateway.ts` | Bearer JWT required (`auth.token`) | Per-room account ownership check (`ACCOUNT_NOT_FOUND` on cross-tenant) |
| `/signals` | `signals.gateway.ts` | Bearer JWT required (`auth.token`) | Verified email + **`VIP_MEMBER`** / `ADMIN` / `SUPER_ADMIN` (`VIP_MEMBERSHIP_REQUIRED`) |
| `/notifications` | `notifications.gateway.ts` | Bearer JWT required (`auth.token`) | Auto-joined to `user:<userId>` room; session revocation disconnects immediately |

## 2. Client → Server & Server → Client Events

### `/market` (Live Quotes, OHLC Bars, Reconciliation, Key Levels)

- **Client → Server:**
  - `market:subscribe` — `{ symbol: string, timeframe: Timeframe, lastSequence?: number }` → ack includes subscription status & latest state
  - `market:unsubscribe` — `{ symbol: string, timeframe: Timeframe }`
  - `market:sync` — `{ symbol: string, timeframe: Timeframe, sinceSequence?: number, sinceCandleTime?: number }` → if `ack.snapshotRequired === true`, reload via `GET /api/v1/candles`
  - `market:heartbeat` — `{ clientTimeMsc?: number }`
- **Server → Client:**
  - `market:quote` — live normalized Bid/Ask/Spread, `digits`, `source`, `brokerServer`, `connectionState`, `isSimulated`, `sequence`
  - `market:candle` — `{ symbol, timeframe, sequence, isClosed, source, marketStatus, connectionState, isSimulated, priceBasis, candle: { time, open, high, low, close, volume, isClosed, isIncomplete?, isSeededFromHistory?, isReconciled? } }`
    - **Lightweight Charts v5 update:** `series.update({ time: candle.time as UTCTimestamp, open, high, low, close })` (`candle.time` is Unix UTC **seconds**)
  - `market:candle-corrected` — `{ symbol, timeframe, source, brokerServer, priceBasis, reason: "BROKER_HISTORY_RECONCILIATION", previous, corrected, diffs, reconciledAt }`
    - **CRITICAL RULE:** Update the existing bar **in place** using `corrected.time` — **never** append a duplicate candle.
  - `market:key-levels` — `{ reason, keyLevels }` (`PDH`/`PDL`/`MLP`, `currentSession.high/low`, `previousWeek`)
  - `market:status` — emitted immediately on connect and on state transitions (`LIVE`, `DELAYED`, `STALE`, `DISCONNECTED`, `CONNECTING`, `UNCONFIGURED`, `MOCK`, `MARKET_CLOSED`)
  - `market:error` — structured error payload

### `/account` (Private Account & Positions Stream)

- **Client → Server:**
  - `account:subscribe` — `{ accountId: string }` (ownership verified server-side)
  - `account:unsubscribe` — `{ accountId: string }`
  - `account:sync` — replay request after reconnect
  - `account:heartbeat`
- **Server → Client:**
  - `namespace:status`, `account:status`
  - `account:updated` — balance/equity/margin/freeMargin/`lastMarginLevel`/`lastPendingOrderCount`
  - `account:positions` — updated open positions & pending orders snapshot
  - `account:trade-action` — Phase 5 `MOCK` preview/confirm/reconcile status update
  - `account:deleted` — clear local state & unsubscribe immediately
  - `account:error`

### `/signals` (VIP-Only Custom Signals)

- **Client → Server:** `signals:subscribe`, `signals:unsubscribe`, `signals:sync`, `signals:heartbeat`
- **Server → Client:** `namespace:status`, `signals:status`, `signals:created`, `signals:updated`, `signals:cancelled`, `signals:expired`, `signals:error`
- **Non-VIP handling:** If a standard `USER` connects without `VIP_MEMBER`, handle `VIP_MEMBERSHIP_REQUIRED` cleanly and show an upgrade/locked state — **do not** loop reconnects!

### `/notifications` (In-App Alerts, News & Membership Sync)

- **Client → Server:**
  - `notifications:sync` — `{ sinceSequence: string, limit: number }` (capped at `100`)
  - `notifications:heartbeat`
- **Server → Client:**
  - `namespace:status`, `system:status`
  - `notifications:created`, `notifications:updated`, `notifications:unread-count`
  - `news:upcoming`, `news:released`
  - `membership:updated` — refresh `/auth/me` & `/membership/me` immediately when received (handles VIP approval/revocation in real time!)

## 3. Reconnection & Auth Hardening Rules for `Frontend/src/lib/ws.ts`

1. Cap automatic token-refresh retries on `connect_error` (`UNAUTHORIZED`) to **1–2 attempts** to prevent infinite reconnect loops.
2. Never retry `connect_error` when `err.data.code` is `VIP_MEMBERSHIP_REQUIRED`, `EMAIL_VERIFICATION_REQUIRED`, or `ACCOUNT_DISABLED`.
3. On every `connect` after disconnect, emit the namespace's `*:sync` event (`market:sync`, `account:sync`, `signals:sync`, `notifications:sync`).
4. On logout, session revocation (`SESSION_REVOKED`), admin role change (`ADMIN_ROLE_CHANGED`), or suspension (`ACCOUNT_SUSPENDED`), the server disconnects **all** open sockets across instances immediately; clear in-memory `accessToken` and redirect to `/login`.
5. Keep `connectionState` truthful: on `disconnect`, immediately stop showing `LIVE` and transition the badge to `DISCONNECTED`.
