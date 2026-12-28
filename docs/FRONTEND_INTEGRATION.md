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
- **Versioned OpenAPI artifact (cross-repo):** `docs/openapi.v1.json` (exported by `pnpm openapi:export` and uploaded on every GitHub Actions CI run).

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

## 2. Authentication Flow

- **Phase 2 (current MVP):** `/market` accepts anonymous connections ONLY in non-production when `MARKET_WS_PUBLIC_MOCK=true`. All private namespaces (`/account`, `/signals`, `/notifications`) ALWAYS require a JWT bearer token via `auth: { token: accessToken }`.
- **Phase 3 (next):** `POST /api/v1/auth/login` will return short-lived JWT access token + HttpOnly rotating refresh cookie (never store passwords or refresh tokens in `localStorage`).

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
