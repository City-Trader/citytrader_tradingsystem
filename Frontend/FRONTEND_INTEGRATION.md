# Frontend Integration Guide (Next.js + Lightweight Charts)

> **Important:** In Phase 1–2 local development, the backend emits **SIMULATED MOCK** market data (`source: "MOCK"`, `isSimulated: true`, `connectionState: "MOCK"`). Always display a visible **SIMULATED / MOCK** badge in the UI and never label `MOCK`, `DELAYED`, `STALE`, or `DISCONNECTED` data as `LIVE`.

## 1. Base URLs, Environment Variables & Type Generation

Because `bui-help-frontend` is deployed independently on **Vercel** in its own private GitHub repository, configure these public frontend environment variables per Vercel environment (Development, Preview, Production):

```env
NEXT_PUBLIC_API_URL=https://api.example.com/api/v1
NEXT_PUBLIC_WS_URL=https://api.example.com
```

*(Replace `api.example.com` with your actual backend deployment domain. Never place secrets, tokens, or database URLs in `NEXT_PUBLIC_*` variables.)*

- **Local Development:**
  - `NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1`
  - `NEXT_PUBLIC_WS_URL=http://localhost:4000`
- **Swagger UI (non-prod):** `http://localhost:4000/api/docs`
- **OpenAPI JSON (live):** `http://localhost:4000/api/docs-json`
- **Versioned OpenAPI artifact (cross-repo):** `Frontend/openapi.v1.json` (exported by `pnpm openapi:export` and uploaded on every GitHub Actions CI run).

### Generating TypeScript API Types in `bui-help-frontend`

```bash
# From the exported OpenAPI artifact or live staging endpoint:
npx openapi-typescript ./openapi.v1.json -o ./src/types/api-schema.d.ts
```

### Vercel Preview & Production CORS

The backend allows **only** explicitly configured origins:

- `CORS_ORIGINS`: comma-separated Development / Staging / Production domains (no `*` in production).
- `CORS_PREVIEW_ORIGIN_REGEX`: optional strictly anchored regex (`^...$`) matching only preview URLs for `bui-help-frontend` (e.g. `^https://bui-help-frontend(-[a-z0-9-]+)?\.vercel\.app$`).

Share your exact Vercel project slug/domains with the backend developer so preview and production origins are allowlisted cleanly.

## 2. Authentication, Cookies & Cross-Origin Vercel Architecture (Phase 3)

Recommended production domain layout (placeholders):

- Frontend (Vercel): `https://app.example.com`
- Backend (VPS / Railway / Render): `https://api.example.com`

### Token Storage Rules

- **Access token (`15m` default):** Store in **application memory only** (React state/store/module ref) — never `localStorage`.
- **Refresh token (`7d` default):** Stored by backend in an **`HttpOnly`, `SameSite`, `Secure` cookie** (`buihelp_refresh_token`, path `/api/v1/auth`). Send `credentials: 'include'` on `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all`, `/auth/reset-password`, and `/auth/change-password`.
- **Cross-site Vercel Preview Deployments:** Browsers block or restrict third-party cookies across unrelated domains (`*.vercel.app` ↔ `api.example.com`). Prefer **same-site custom subdomains** (`app.example.com` + `api.example.com`, `SameSite=Lax`) or a **Next.js BFF proxy route** (`/api/proxy/*`) for preview environments — never weaken cookie or CORS security.

### Single-Flight Refresh Coordinator (Prevents Concurrent Refresh Races)

Because the backend enforces **atomic refresh token rotation with reuse detection**, two parallel tabs/requests calling `/auth/refresh` with the same cookie will revoke the session family. Deduplicate refreshes in the frontend API client:

```ts
let refreshPromise: Promise<string | null> | null = null;

export async function refreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const body = await res.json();
        return body.success ? (body.data.accessToken as string) : null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}
```

### Phase 3 REST Flow Summary

1. `POST /auth/register` `{ fullName, email, password }` → creates `USER` account + sends verification email.
2. `POST /auth/email/verify` `{ token }` → single-use verification (required before IB submission).
3. `POST /auth/login` `{ email, password }` → sets HttpOnly refresh cookie, returns `{ accessToken, expiresIn, user }`.
4. `GET /auth/me` (`Authorization: Bearer <accessToken>`) → user profile, roles, permissions, `ibStatus`, `entitlements` (`tradeExecution` is always `false`).
5. `POST /ib/verify` `{ mt5AccountId, brokerServer, email }` → **never ask users for MT5 trading passwords**.
6. `GET /ib/status` & `GET /ib/history` → poll verification status (`PENDING`, `VERIFIED`, `REJECTED`, `REVOKED`).
7. Admin (`ADMIN` / `SUPER_ADMIN` only): `GET /admin/ib-verifications`, `POST /admin/ib-verifications/:id/{approve,reject,revoke}`, `GET /admin/users`, `GET /admin/audit-logs`.
8. Socket.IO auth: pass `auth: { token: accessToken }` on `/market` (when `MARKET_ACCESS_POLICY !== 'PUBLIC_MOCK'`) and ALWAYS on `/account`, `/signals`, `/notifications`. On `connect_error` with `err.data.code === 'UNAUTHORIZED'`, run `refreshAccessToken()`, update `socket.auth = { token }`, and call `socket.connect()`.

### Live vs Mock vs Not Yet Implemented

- **LIVE (Phases 1–4):** Auth, Email verification (`DEV`/`TEST` locally; `SMTP` required in prod), Sessions & refresh rotation, Password reset/change, RBAC, User profile, IB manual submission/review/revocation, Entitlements, Audit logs, Health/Metrics/OpenAPI `v0.3.0`, Strategy registry/approval gates, Signal lifecycle + transactional outbox + `/signals` WebSocket.
- **MOCK_ONLY:** Market data feed (`XAUUSD`), historical candles, quotes, key levels, indicators, mock risk specs (`isMockSpec: true`), optional `TEST_FIXTURE_DETERMINISTIC` strategy (dev/test only — forbidden in production).
- **BLOCKED:** Official Lirunex Partner/Market Data API, production SMTP credentials, and owner-approved proprietary Buy/Sell trading strategy rules.
- **NOT_IMPLEMENTED (Phases 5–6):** MT5 account link & bulk TP/SL (`tradeExecution=false`), Economic calendar, Telegram bot, Trading journal.

## 3. REST Endpoints for Chart MVP

| Action | Request | Notes |
| --- | --- | --- |
| Load symbol specs | `GET /api/v1/symbols` | Use `digits`, `point`, `isMockSpec`, `tradingSessions` |
| Load chart snapshot | `GET /api/v1/candles?symbol=XAUUSD&tf=M5&limit=500` | Oldest-first Unix **seconds**; pass straight into `series.setData()` |
| Latest bid/ask/spread | `GET /api/v1/quotes?symbol=XAUUSD` | `time_msc` is Unix **milliseconds** |
| Feed badge & health | `GET /api/v1/market/status` | Render `connectionState`, `quoteAgeMs`, `dataWarning` |

## 4. TypeScript Types (Summary)

```ts
import type {
  ApiResponse,
  CandleQueryMeta,
  ConnectionState,
  MarketCandleEvent,
  MarketQuoteEvent,
  MarketStatusDto,
  MarketStatusEvent,
  MarketSubscribeAck,
  MarketSyncAck,
  OhlcCandle,
  QuoteSnapshotDto,
  SymbolSpecDto,
  Timeframe,
} from '@bui-help/shared-types';
```

## 5. Loading Historical Candles (Lightweight Charts)

```ts
async function loadCandles(symbol: string, timeframe: Timeframe, limit = 500) {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_API_URL}/candles?symbol=${encodeURIComponent(symbol)}&tf=${timeframe}&limit=${limit}`,
    { cache: 'no-store' },
  );
  const json = (await res.json()) as ApiResponse<OhlcCandle[], CandleQueryMeta>;
  if (!json.success) {
    throw new Error(`${json.error.code}: ${json.error.message}`);
  }
  return json; // json.data is sorted oldest-first; json.meta carries source & connectionState
}

// In your chart component:
// const { data, meta } = await loadCandles('XAUUSD', 'M5', 500);
// candlestickSeries.setData(data.map(c => ({
//   time: c.time as UTCTimestamp,
//   open: c.open, high: c.high, low: c.low, close: c.close,
// })));
```

## 6. Socket.IO Real-Time Connection & Reconnect Logic

```ts
import { io, Socket } from 'socket.io-client';
import { WS_EVENTS, WS_NAMESPACES } from '@bui-help/shared-types';

let lastSequence = 0;
let currentEpoch = '';

const socket: Socket = io(`${process.env.NEXT_PUBLIC_WS_URL}${WS_NAMESPACES.MARKET}`, {
  transports: ['websocket'],
  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 15000,
  // Phase 3+: pass JWT access token
  // auth: { token: accessToken },
});

function subscribe(symbol: string, timeframe: string) {
  socket.emit(
    WS_EVENTS.MARKET_SUBSCRIBE,
    { symbol, timeframe, lastSequence: lastSequence || undefined },
    async (ack: MarketSubscribeAck) => {
      if (!ack.ok) {
        console.error('Subscribe failed:', ack.error);
        return;
      }
      if (ack.serverEpoch !== currentEpoch || ack.snapshotRequired) {
        currentEpoch = ack.serverEpoch;
        const fresh = await loadCandles(symbol, timeframe as Timeframe, 500);
        // candlestickSeries.setData(fresh.data)
        lastSequence = fresh.meta?.latestSequence ?? ack.latestSequence;
        return;
      }
      for (const evt of ack.replayedEvents) {
        if (evt.sequence > lastSequence) {
          // candlestickSeries.update(evt.candle)
          lastSequence = evt.sequence;
        }
      }
    },
  );
}

socket.on('connect', () => {
  subscribe('XAUUSD', 'M5');
});

socket.on('disconnect', () => {
  // IMMEDIATELY show DISCONNECTED badge — never keep LIVE visible.
  setConnectionState('DISCONNECTED');
});

socket.on(WS_EVENTS.MARKET_STATUS, (status: MarketStatusEvent) => {
  setConnectionState(status.connectionState);
});

socket.on(WS_EVENTS.MARKET_QUOTE, (quote: MarketQuoteEvent) => {
  setQuote(quote);
});

socket.on(WS_EVENTS.MARKET_CANDLE, (evt: MarketCandleEvent) => {
  if (evt.sequence <= lastSequence) return; // Deduplicate
  lastSequence = evt.sequence;
  // candlestickSeries.update({ time: evt.candle.time as UTCTimestamp, ...evt.candle });
});
```

## 7. Error Handling & UI States

Always map REST failures using `error.code`:

- `INVALID_SYMBOL`, `INVALID_TIMEFRAME`: Show user-friendly selector error.
- `FEED_STALE`, `FEED_DISCONNECTED`: Display warning banner; disable any trade submission controls.
- `MARKET_CLOSED`: Display closed-session indicator; do not expect live tick updates.
- `RATE_LIMITED`: Back off retries using exponential delay.
- `UNAUTHORIZED`: Redirect to login or refresh access token (Phase 3).

Required UI badge states: `MOCK`, `LIVE`, `DELAYED`, `STALE`, `DISCONNECTED`, `MARKET_CLOSED`, plus last-updated timestamp.

## 8. Phase 4 — Rendering Key Levels & Signals on Lightweight Charts

Maintain a `Map<string, IPriceLine>` (keyed by `${type}` or `${signalId}:${role}`) and call `series.removePriceLine(old)` or `line.applyOptions(...)` on updates so you **never duplicate price lines**:

```ts
const priceLines = new Map<string, ReturnType<typeof candlestickSeries.createPriceLine>>();

function upsertLine(key: string, price: number, title: string, color: string, lineStyle = 0) {
  const existing = priceLines.get(key);
  if (existing) {
    existing.applyOptions({ price, title, color, lineStyle });
    return;
  }
  priceLines.set(
    key,
    candlestickSeries.createPriceLine({ price, color, lineWidth: 1, lineStyle, axisLabelVisible: true, title }),
  );
}

// 1. Key Levels (from GET /api/v1/key-levels/XAUUSD & WS `market:key-levels`)
for (const lvl of keyLevels.levels) {
  const label = keyLevels.isSimulated ? `${lvl.type} (SIM)` : lvl.type;
  upsertLine(`kl:${lvl.type}`, lvl.price, label, lvl.type === 'MLP' ? '#eab308' : '#64748b', 2);
}

// 2. Active Signal SL / TP1 / TP2 lines & Entry Zone (from GET /api/v1/signals/active & `/signals` WS)
function renderSignal(signal: SignalDto) {
  if (signal.stopLoss) upsertLine(`sig:${signal.id}:sl`, Number(signal.stopLoss), 'SL', '#ef4444', 0);
  if (signal.tp1) upsertLine(`sig:${signal.id}:tp1`, Number(signal.tp1), 'TP1', '#22c55e', 2);
  if (signal.tp2) upsertLine(`sig:${signal.id}:tp2`, Number(signal.tp2), 'TP2', '#16a34a', 2);
  if (signal.entryLow && signal.entryHigh) {
    upsertLine(`sig:${signal.id}:elo`, Number(signal.entryLow), 'Entry Low', '#3b82f6', 1);
    upsertLine(`sig:${signal.id}:ehi`, Number(signal.entryHigh), 'Entry High', '#3b82f6', 1);
  }
  // Marker: place BUY belowBar / SELL aboveBar at sourceCandleTime (Unix seconds) using setMarkers().
}
```

- **Always display a `SIMULATED / MOCK` badge** whenever `signal.isSimulated === true` or `keyLevels.isSimulated === true`.
- **Never** treat a `PENDING`/`ACTIVE` signal as an executed MT5 trade, and always show the Risk Calculator disclaimer (`estimatedRisk` is not a guaranteed maximum loss).

## 7. Phase 5: MT5 Accounts, Positions, Bulk TP/SL & `/account` WebSocket (City Trader)

> **Safety Contract:** Live real-money broker execution is **DISABLED** (`GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `entitlements.tradeExecution=false`). All Phase 5 working flows operate strictly on **SIMULATED MOCK demo** accounts (`isSimulated: true`) in non-production environments. Official Lirunex API access remains unconfirmed; `LIRUNEX_OFFICIAL`, `METAAPI`, and `MT5_BRIDGE` return `503 PROVIDER_NOT_CONFIGURED`.

### Key REST Endpoints (`OpenAPI v0.4.0`, 68 paths / 71 operations)

- `GET /api/v1/trading/safety-status` — global/live trading switches & provider readiness
- `GET /api/v1/accounts/providers/status` — broker provider capability status
- `POST /api/v1/accounts/connect` — link a simulated `DEMO` (`USD`) or `CENT_DEMO` (`USC`) account (requires verified email; optional `credentialSecret` is AES-256-GCM encrypted and **never** returned)
- `GET /api/v1/accounts` & `GET /api/v1/accounts/:id` — owned accounts only (`404` on cross-user access)
- `POST /api/v1/accounts/:id/sync` — refresh balance, equity, margin, open positions, and closed history
- `DELETE /api/v1/accounts/:id` — soft-delete account and purge stored credentials
- `GET /api/v1/accounts/:id/positions?refresh=true&symbol=XAUUSD&side=BUY` — open positions, pending orders, and weighted average entry prices (`summary.averageBuyEntry` / `summary.averageSellEntry`, 5-decimal string precision)
- `GET /api/v1/accounts/:id/exposure?refresh=true` — total buy/sell volume, `netVolume`, `hedgedVolume`, `netDirection`, `grossExposureNotional`, `marginLevelPercent`, and `bySymbol` breakdown
- `GET /api/v1/accounts/:id/history?page=1&limit=20` — paginated closed positions/deals
- `POST /api/v1/accounts/:id/breakeven-policy/evaluate` — read-only deterministic Auto Breakeven evaluator (`autonomousExecutionEnabled: false`; returns `eligibleTickets` for explicit preview/confirm)
- `POST /api/v1/accounts/:id/bulk-actions/preview` — expiring preview with `stopsLevel`, `freezeLevel`, lot grid, and stale-data validation (`SET_ALL_BUY_TPSL`, `SET_ALL_SELL_TPSL`, `MODIFY_SELECTED`, `CLOSE_SELECTED` including partial close, `CLOSE_PROFIT_ONLY`, `CLOSE_ALL`, `AUTO_BREAKEVEN_TP1`)
- `POST /api/v1/accounts/:id/bulk-actions/confirm` — requires `{ previewId, idempotencyKey, confirm: true }`; optimistic concurrency prevents duplicate execution; returns per-ticket results
- `POST /api/v1/accounts/:id/bulk-actions/:actionId/cancel` — cancel unused preview
- `POST /api/v1/accounts/:id/bulk-actions/:actionId/reconcile` — resolve `NEEDS_RECONCILIATION` actions against provider state (**never** blindly retry uncertain trades)
- `GET /api/v1/accounts/:id/bulk-actions` & `GET /api/v1/accounts/:id/bulk-actions/:actionId` — list and inspect trade actions
- `POST /api/v1/admin/trading/emergency-disable` (`ADMIN`/`SUPER_ADMIN`) & `POST /api/v1/admin/trading/emergency-clear` (`SUPER_ADMIN` only) — multi-instance runtime emergency halt switch (clearing never enables live trading)

### Feature Status Matrix (Phase 5)

| Feature | Status | Notes |
| --- | --- | --- |
| Auth, RBAC, IB Verification, Signals, Key Levels, Risk Calc | **IMPLEMENTED** | Phases 1–4 preserved intact |
| Accounts, Sync, Positions, Avg Entry, Exposure, History | **SIMULATED (`MOCK`)** | Strict tenant isolation (`404` IDOR protection) |
| Bulk TP/SL, Partial Close, Close Profit/All, Breakeven Policy, Reconciliation | **SIMULATED (`MOCK`)** | Two-step Preview → Confirm; never auto-executes |
| Emergency Execution Disable Switch | **IMPLEMENTED** | Halts simulated & future execution across instances |
| Private `/account` Socket.IO | **IMPLEMENTED** | Ownership-gated rooms + session revocation disconnect |
| Python MT5 Bridge + `MT5BridgeMarketDataProvider` | **BLOCKED_AWAITING_AUTHORIZED_DEMO_ACCOUNT** | Code & unit tests pass; local terminal is logged into a `REAL` account (`trade_mode_code: 2`), not `DEMO` |
| Official Lirunex API, MetaApi Cloud, Live Trading | **UNAVAILABLE / DISABLED** | `503 PROVIDER_NOT_CONFIGURED`; `tradeExecution=false` |
| Economic Calendar, Telegram Bot, Trading Journal | **UNAVAILABLE (Phase 6)** | Not started |

### Private `/account` Socket.IO Namespace

- Connect with `io(NEXT_PUBLIC_WS_URL + '/account', { auth: { token: accessToken } })`
- Emit `account:subscribe` `{ accountId }` (ownership verified server-side; cross-tenant attempts return `{ ok: false, error: { code: 'ACCOUNT_NOT_FOUND' } }`)
- Ack includes `{ ok, accountId, serverEpoch, latestSequence, isSimulated, account, positions }`
- Listen for `account:updated`, `account:positions`, `account:trade-action`, `account:deleted`, `account:status`, and `account:error`
- On `account:deleted` or session revocation, the server removes/disconnects the socket immediately.

### UI Requirements for City Trader Frontend

- Render a persistent **DEMO / SIMULATED** badge when `account.isSimulated === true`.
- Never request MT5 master/trading passwords for IB verification or `MOCK` demo linking.
- Display the two-step **Preview → Review Skipped/Invalid Tickets → Explicit Confirm** dialog with a countdown to `previewExpiresAt`.
- If an action returns `status: "NEEDS_RECONCILIATION"`, disable automatic retry and show a **Reconcile Status** button calling `POST .../reconcile`.
- Preserve MT5 ticket IDs as **strings** (never `Number(ticket)`).

---

## Phase 6 Integration Summary (OpenAPI `v0.5.0`)

- **OpenAPI Contract:** `v0.5.0` — **109 paths / 117 operations** ([openapi.v1.json](./openapi.v1.json))
- **Postman Collection:** `City Trader Trading WebApp API (Phase 1-6)` — **19 folders** ([postman_collection.json](./postman_collection.json))
- **External providers default to `MOCK`** (economic calendar & Telegram bot). Show `isSimulated: true` badges and stale/empty states honestly.

### Economic Calendar & News Alerts

- `GET /api/v1/economic-calendar/events` (filters: `from`, `to`, `currency`, `country`, `impact`, `category`, `status`, `page`, `limit`)
- `GET /api/v1/economic-calendar/upcoming` (for countdown badges; `actual: null` until confirmed)
- `GET /api/v1/economic-calendar/status` (`healthState`: `HEALTHY` | `STALE` | `DEGRADED` | `NOT_CONFIGURED`)
- `GET /api/v1/economic-calendar/events/:id`

### Notifications Center & `/notifications` WebSocket

- REST: `GET /api/v1/notifications`, `GET /api/v1/notifications/unread-count`, `PATCH /api/v1/notifications/:id/read`, `PATCH /api/v1/notifications/read-all`, `GET/PATCH /api/v1/notifications/preferences` (`marketingOptIn` defaults `false`).
- WebSocket namespace `/notifications` (JWT Bearer handshake):
  - Server events: `namespace:status`, `notifications:created`, `notifications:updated`, `notifications:unread-count`, `news:upcoming`, `news:released`, `membership:updated`, `system:status`.
  - Replay on reconnect: emit `notifications:sync` with `{ sinceSequence: "<lastSeq>", limit: 50 }` (capped at `100`). Refresh via REST if a gap is detected.

### Telegram Linking, VIP Membership & Admin Jobs

- `POST /api/v1/telegram/link` (`deepLinkUrl`, `expiresAt`; `verificationCode` only in non-prod `MOCK` mode).
- `GET /api/v1/telegram/status` (`syncStatus`: `NOT_LINKED` | `PENDING` | `SYNCHRONIZED` | `FAILED` | `REVOKED` | `UNKNOWN`).
- `DELETE /api/v1/telegram/link` (explicit unlink).
- `GET /api/v1/membership/me`, `GET /api/v1/membership/status`.
- Admin: `GET /api/v1/admin/memberships`, `POST /api/v1/admin/memberships/:id/{approve|revoke|resync}`, `GET /api/v1/admin/jobs/{status|failed}`, `POST /api/v1/admin/jobs/:id/retry`, `POST /api/v1/admin/jobs/:queue/{pause|resume}`.

### Trading Journal & Analytics

- Journal: `POST/GET /api/v1/journal/entries`, `GET/PATCH/DELETE /api/v1/journal/entries/:id`, `POST /api/v1/journal/import/preview`, `POST /api/v1/journal/import/confirm`, `GET /api/v1/journal/import/jobs/:id`, `GET /api/v1/journal/export` (formula-injection-safe CSV), `POST /api/v1/journal/import/broker-history` (`503 BROKER_HISTORY_NOT_AVAILABLE`).
- Analytics: `GET /api/v1/analytics/{overview|pnl-curve|drawdown|daily|weekly|monthly|symbols|strategies|sessions}` (filters: `accountId`, `from`, `to`, `symbol`, `strategyId`, `direction`, `currency`, `source`, `startingBalance`).
- Financial values are Decimal **strings** (e.g., `"100.0000"`). Handle `null` cleanly for `profitFactor`, `averageRMultiple`, `trueEquityDrawdown` (always `null`), and empty states (`completeness: "EMPTY"`).
- Keep `USD` and `USC` distinct (backend converts `1 USD = 100 USC` when requested; unconfigured FX rates appear in `unconvertedCurrencies` with `completeness: "PARTIAL"`).
- Safety: `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `MARKET_DATA_PROVIDER=MOCK`, `tradeExecution=false`.

### Important Contract Change — IB Verification Removed (`VIP_MEMBER` Model)

- **Do NOT require IB verification in the frontend.** Legacy `/api/v1/ib/*` endpoints are marked `deprecated: true` in OpenAPI `v0.5.0` (kept only for historical audit data).
- Target roles: `USER`, `VIP_MEMBER`, `ADMIN`, `SUPER_ADMIN` (`IB_VERIFIED_MEMBER` is deprecated and **not** auto-promoted to `VIP_MEMBER`).
- Verified-email `USER` has access to market data/charts, key levels, indicators, risk calculator, economic calendar, news alerts, journal, analytics, and authorized account sync (`entitlements.memberChartAccess: true`, `entitlements.riskCalculator: true`).
- `VIP_MEMBER` (independent of broker/IB affiliation) unlocks `entitlements.customSignals: true`, `entitlements.telegramVip: true`, and `/signals` WebSocket (unauthorized non-VIP sockets receive `error.code = "VIP_MEMBERSHIP_REQUIRED"`).
- `entitlements.tradeExecution` remains strictly `false`.

## Phase 6.1 Addendum — MetaRPC Read-Only Provider Preparation

- New additive enum value in `MarketDataProviderType`: **`METARPC`** (disabled by default; `MARKET_DATA_PROVIDER` remains `MOCK`).
- New additive `ConnectionState` values: **`CONNECTING`** and **`UNCONFIGURED`**.
  - UI must display `UNCONFIGURED` when a non-mock provider lacks credentials or SDK license approval — never display `LIVE` or silently substitute `MOCK` prices.
  - UI must display `CONNECTING` until the backend confirms a validated, fresh, non-simulated `DEMO` quote.
- `GET /api/v1/trading/safety-status` now includes `METARPC` in `providers[]` with `configured: false`, `isSimulated: false`, and `supportsLiveTrading: false` until approved. Option B (`MetaRpcRestReadOnlyAdapter`, official `mt5.mrpc.pro` REST + `WS /OnSymbolTick`) is implemented behind `METARPC_ENABLED=false` (default `MOCK` remains active until live PoC and broker market-data redistribution permission are confirmed).
- No breaking changes to any existing Phase 1–6 REST endpoints or Socket.IO payloads. `VIP_MEMBER` remains independent of IB verification and broker affiliation.

### Illustrative Contract Examples (MOCK / Non-Live — NOT Verified Broker Payloads)

> **Warning:** All values below are **illustrative schema examples only**, not live Lirunex, Exness, or MetaRPC market captures.

- **Provider Status (`UNCONFIGURED`):** `{ "provider": "METARPC", "connectionState": "UNCONFIGURED", "isSimulated": false, "quoteAgeMs": null, "dataWarning": "Feed state is UNCONFIGURED. Do not treat cached data as LIVE." }`
- **Stale Quote State:** `{ "symbol": "XAUUSD", "brokerSymbol": "XAUUSD", "bid": 3650.2, "ask": 3650.45, "spread": 0.25, "digits": 2, "time_msc": 1767000000000, "ageMs": 22500, "connectionState": "STALE", "isSimulated": false }`
- **Disconnected State:** `{ "provider": "METARPC", "connectionState": "DISCONNECTED", "isSimulated": false, "quoteAgeMs": 45000, "dataWarning": "Feed state is DISCONNECTED. Do not treat cached data as LIVE." }`
- **Historical Candle Entry (`M5`):** `{ "time": 1767000000, "open": 3648.0, "high": 3652.0, "low": 3647.0, "close": 3650.0, "volume": 120, "isClosed": true }`
- **Unavailable Signal (`USER` without `VIP_MEMBER`):** `{ "success": false, "error": { "code": "VIP_MEMBERSHIP_REQUIRED", "message": "Active VIP membership is required to access custom signals." } }`
- **Confirmed Broker Symbol Spec Shape:** `{ "canonicalSymbol": "XAUUSD", "brokerSymbol": "XAUUSDm", "provider": "METARPC", "digits": 2, "point": "0.01", "tickSize": "0.01", "tickValue": "1.00000", "contractSize": "100.0000", "minLot": "0.0100", "maxLot": "100.0000", "lotStep": "0.0100", "stopsLevelPoints": 10, "freezeLevelPoints": 5, "isMockSpec": false }`

### Phase 6.1 Option B Contract Addendum (`OpenAPI v0.5.2`)

- **Additive `OhlcCandle` fields (all optional):**
  - `isIncomplete?: boolean` — `true` when a forming bar started mid-interval without broker opening history (display warning; do not treat `open` as authoritative).
  - `isSeededFromHistory?: boolean` — `true` when the forming bar was seeded from authoritative broker history.
  - `isReconciled?: boolean` — `true` once a closed bar has been reconciled/confirmed against broker history.
- **New WebSocket event on `/market`:** `market:candle-corrected`
  - Payload: `{ symbol, timeframe, source, brokerServer, priceBasis, reason: "BROKER_HISTORY_RECONCILIATION", previous, corrected, diffs, reconciledAt }`
  - **Frontend requirement:** update the existing Lightweight Charts candle strictly by its original open time (`candle.time`, Unix UTC seconds) rather than appending a duplicate bar. Reconciliation events never re-trigger duplicate signals.
- **Additive `BrokerAccountDto` fields (all optional):**
  - `lastMarginLevel?: string | null` — broker margin level percentage string (`null` when margin used is `0`).
  - `lastPendingOrderCount?: number` — pending order count captured during the latest sync.
- **Updated endpoint:** `POST /api/v1/journal/import/broker-history`
  - Body (optional): `{ brokerAccountId?, fromUtc?, toUtc? }`.
  - Returns `503 BROKER_HISTORY_NOT_AVAILABLE` when `TRADING_ACCOUNT_PROVIDER` is `MOCK` or unconfigured.
  - When `TRADING_ACCOUNT_PROVIDER=METARPC`, imports closed positions only (never balance/deposit deals), deduplicates by stable `externalTradeId`, and returns `{ status: "EMPTY_HISTORY" | "COMPLETED", provider, brokerServer, accountCurrency, totalPositionsFetched, totalDealsFetched, importedCount, deduplicatedCount, skippedBalanceDeals, skippedInvalidTimestamps }`.
- **Empty analytics contract:** When `totalTrades === 0`, return `completeness: "EMPTY"`, `winRate: null`, `profitFactor: null`, `expectancy: null`, `trueEquityDrawdown: null`, and zeroed monetary totals. Never mix `isSimulated: true` and `isSimulated: false` records.
- **Provider availability states:** `UNCONFIGURED`, `CONNECTING`, `LIVE` (only fresh validated non-simulated feed), `DELAYED`, `STALE`, `MOCK` (always simulated — never labeled `LIVE`), `DISCONNECTED`, `MARKET_CLOSED`.
- **Real vs simulated labeling:** Always inspect `isSimulated` and `provider` on every candle, quote, symbol spec, account, journal entry, and analytics response (`METARPC` uses `isSimulated: false`; `MOCK` uses `isSimulated: true`).

### Phase 6.1 Final Verified Account, Journal & Analytics Handoff (`OpenAPI v0.5.2`)

- **Important Demo vs Real-Money Clarification:**
  - `isSimulated: false` means **actual broker-supplied data** (not synthetic City Trader `MOCK` data). The connected `MetaQuotes-Demo` account remains a **`DEMO`** account (`accountType: "DEMO"`).
  - Demo profit (e.g. `51.8000 USD` across the 12 tested `XAUUSD BUY 0.05` demo trades) is **NOT** real-money profit.
  - Any observed `100.00%` win rate applies strictly to that 12-trade sample and does **NOT** imply future trading performance.
  - Frontend must always display both `accountType` (`DEMO` vs `CENT_DEMO`) and `isSimulated` alongside `provider` (`METARPC` vs `MOCK`).
- **Verified REST Flows (email-verified `USER`, `TRADING_ACCOUNT_PROVIDER=METARPC`):**
  - `GET /api/v1/accounts/providers/status` → inspect `activeTradingAccountProvider`, `metarpc.configured`, `metarpc.isSimulated: false`, `metarpc.supportsLiveTrading: false`, `globalTradingEnabled: false`, `liveTradingEnabled: false`.
  - `POST /api/v1/accounts/connect` → `{ provider: "METARPC", brokerServerCode: "MetaQuotes-Demo", accountLogin, accountType: "DEMO", currency: "USD" }`; rejects `LIVE` with `403 LIVE_TRADING_BLOCKED` and mismatched login with `403 FORBIDDEN` (zero orphan rows created).
  - `POST /api/v1/accounts/:id/sync` → refreshes `lastBalance`, `lastEquity`, `lastMargin`, `lastFreeMargin`, `lastMarginLevel`, `lastPendingOrderCount`, and open/closed positions (`404` for other users).
  - `GET /api/v1/accounts/:id/positions` & `GET /api/v1/accounts/:id/exposure` → read-only DTOs with truthful `dataWarning`/`note` referencing upstream terminal-level read-only status (`NOT_VERIFIED` on existing terminal).
  - `POST /api/v1/accounts/:id/bulk-actions/preview` → strictly blocked on read-only `METARPC` accounts (`403 LIVE_TRADING_BLOCKED`).
  - `POST /api/v1/journal/import/broker-history` → `{ brokerAccountId }` imports closed positions only (`source: "AUTHORIZED_BROKER_HISTORY"`, `isSimulated: false`), excludes balance/deposit deals (`skippedBalanceDeals`), and deduplicates repeat imports (`importedCount: 0`, `deduplicatedCount: N`).
  - `GET /api/v1/journal/entries?limit=50` → returns owned imported entries (cross-tenant access returns empty list / `404`).
  - `GET /api/v1/analytics/{overview|pnl-curve|drawdown|daily|weekly|monthly|symbols}` → supports `?accountId=<uuid>&startingBalance=<decimal>` with ownership enforcement (`404` cross-tenant); returns `profitFactor: null` with `profitFactorReason: "ZERO_LOSS_TRADES"` when losing trades are zero, and `trueEquityDrawdown: null`.
- **Safety Guarantees Preserved:** `EmailVerifiedGuard`, JWT session validation, ownership checks / `404` cross-tenant isolation, read-only MetaRPC API facade, `LIVE` account rejection, `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`.
- **External Standalone Demo UI (Outside This Repository):** A separate local developer dashboard (`city-trader-demo-ui/index.html`, **not** included in this backend repository or PR) includes a Tab 4 (`4. Account & Journal (P6.1)`) wired to the `METARPC` endpoints above for manual local inspection. Interactive browser click-through testing against a running port `4000` API was **not** performed during automated verification (backend checks ran against compiled `AppModule` over HTTP with port `4000` stopped afterward).

---

## Phase 7 Backend Integration Support Addendum (`OpenAPI v0.5.3`)

- **OpenAPI Contract:** `v0.5.3` — **114 paths / 125 operations** ([openapi.v1.json](./openapi.v1.json)).
- **Postman Collection:** `City Trader Trading WebApp API (Phase 1-7)` — **21 folders** ([postman_collection.json](./postman_collection.json)).
- **Action Required for Frontend Developer:** Re-run `npx openapi-typescript ./openapi.v1.json -o ./src/types/api-schema.d.ts` in `Frontend/` after pulling this update. (Backend PRs never modify `Frontend/src/`.)
- **New `SUPER_ADMIN`-Only Admin User Endpoints:**
  - `PATCH /api/v1/admin/users/{id}/roles` (`roles:manage`; rejects self-edit `403`, final active `SUPER_ADMIN` `409 CONFLICT`, deprecated `IB_VERIFIED_MEMBER` grant `400`, VIP role/membership mismatch `409 INVALID_MEMBERSHIP_TRANSITION`).
  - `POST /api/v1/admin/users/{id}/suspend` (`users:manage`; rejects self-suspend `403`, final active `SUPER_ADMIN` `409`, revokes all sessions & disconnects WS, blocks login with `403 ACCOUNT_DISABLED`).
  - `POST /api/v1/admin/users/{id}/reactivate` (`users:manage`; restores login without restoring previously revoked sessions).
- **New User-Owned `NewsAlertRule` CRUD Endpoints:**
  - `GET /api/v1/news-alerts/rules`, `POST /api/v1/news-alerts/rules`, `GET /api/v1/news-alerts/rules/{id}`, `PATCH /api/v1/news-alerts/rules/{id}`, `DELETE /api/v1/news-alerts/rules/{id}` (per-user max `NEWS_ALERT_MAX_RULES_PER_USER=20`, cross-tenant `404`, `IN_APP` & `TELEGRAM` fail-closed when disabled).
- **Opt-In Development Seed Accounts:** See [DEVELOPMENT_ENVIRONMENT_GUIDE.md](../Backend/docs/DEVELOPMENT_ENVIRONMENT_GUIDE.md) (`SEED_DEV_ACCOUNTS=false` default; requires `DEV_SEED_PASSWORD` `>= 12` chars in `development`/`test`, hard-refused in `staging`/`production`).
- **Staging Hardening:** See [STAGING_INTEGRATION_GUIDE.md](../Backend/docs/STAGING_INTEGRATION_GUIDE.md) (`TRUST_PROXY`, `HTTP_JSON_LIMIT=1mb`, optional `SWAGGER_PROTECT_TOKEN`).
