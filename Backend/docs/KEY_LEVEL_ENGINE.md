# Key Level & Indicator Engine Specification

Pure calculation modules reside in `packages/trading-core/src/key-levels.ts` and `packages/trading-core/src/indicators.ts` with zero NestJS, Prisma, or Redis coupling.

## 1. Key Level Engine (`computeKeyLevels`)

Uses `BrokerServer.timezone` and `tradingSessionsJson` rollover boundaries via `packages/trading-core/src/trading-session.ts` (DST-aware via `Intl.DateTimeFormat`).

- **PDH** = highest valid closed-bar high of the most recent completed trading session strictly before the current broker day.
- **PDL** = lowest valid closed-bar low of the most recent completed trading session.
- **MLP** = `(PDH + PDL) / 2` (Decimal-rounded to symbol `digits`).
- **Daily Open / Current Day High / Current Day Low** = computed across current broker session bars (includes active bar).
- **Previous Week High / Low** = computed across the most recent completed trading week (skips empty weekends/holidays).
- **Configured Session Levels** = computed only for explicitly provided `{ name, startHourUtc, endHourUtc }` windows.

### Completeness Rules

- Empty history → `dataStatus: "UNAVAILABLE"`, `levels: []`.
- Fewer bars than `minPreviousSessionBars` (or < 50% of `expectedBarsPerSession`) → `dataStatus: "INCOMPLETE"`, PDH/PDL/MLP withheld (never fabricated!).

### Streaming (`market:key-levels`)

`KeyLevelsService` caches snapshots keyed by `(provider, brokerServer, symbol, timeframe, priceBasis)` and emits `market:key-levels` **only** when a fingerprint changes (`SESSION_ROLLOVER`, `NEW_HIGH`, `NEW_LOW`, `RECONCILIATION`, or `STATUS_CHANGE`).

## 2. Indicator Engine (`packages/trading-core/src/indicators.ts`)

| Indicator | Formula & Initialization | Warm-up | Default Basis |
| --- | --- | --- | --- |
| `SMA` | Mean of last `period` confirmed closed-bar closes | `period` | Broker `priceBasis` (`BID`) |
| `EMA` | Seeded with `SMA(period)`, multiplier `k = 2 / (period + 1)` | `period` | Closed-bar close |
| `ATR` | Wilder smoothing seeded with mean of first `period` True Ranges | `period + 1` | Closed-bar H/L/prevC |
| `RSI` | Wilder smoothing (`100 - 100 / (1 + avgGain/avgLoss)`); flat = `50`, no loss = `100` | `period + 1` | Closed-bar close |
| `ROLLING_HIGH_LOW` | `max(high)`, `min(low)`, and midpoint over last `period` closed bars | `period` | Closed-bar H/L |

- Excludes unclosed active bars by default (`includeOpen = false`) to prevent silent repainting.
- Exposes incremental O(1) helpers (`updateEmaNext`, `updateAtrNext`, `updateRsiStateNext`).
- Exposes `SupportResistanceProvider` interface without inventing proprietary S/R heuristics.
