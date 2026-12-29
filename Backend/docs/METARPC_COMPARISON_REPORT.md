# City Trader — MetaRPC & MT5 Bridge Comparison Report

> **Verification Status (`2026-12-29`):**
>
> - **Option B `MetaRpcRestReadOnlyAdapter` (`MetaQuotes-Demo`):** `VERIFIED_LIVE` for read-only market data (`XAUUSD`, `M1`–`D1`, `WS /OnSymbolTick`, NestJS Socket.IO `/market`, key levels, indicators, forming & closed candle parity) under explicit owner testing waiver `2` (see read-only caveat below).
> - **Option A `MetaRPC/NodeMT5` SDK:** `BLOCKED_AWAITING_SDK_LICENSE` (missing root `LICENSE` file; not installed or vendored).
> - **Local Python MT5 Bridge (`Backend/mt5-bridge/`):** `BLOCKED_AWAITING_AUTHORIZED_DEMO_ACCOUNT` (Exness terminal returns `-6`; unit tests `3/3` PASS).

## 1. Live Parity Comparison — City Trader (`METARPC`) vs. Direct MetaRPC (`MetaQuotes-Demo`, `XAUUSD`, `BID`)

Observation window: `2026-12-29T12:36:21Z` – `2026-12-29T12:36:28Z`. Same provider (`METARPC`), symbol (`XAUUSD`), broker server (`MetaQuotes-Demo`), and price basis (`BID`).

### 1.1 Forming Candles (After Pagination & Seeding Fix)

| Timeframe | Bucket Open (UTC) | Broker Open | City Trader Open | Open Diff | Valid H/L Bounds | `isIncomplete` | City Trader Vol / Broker Vol |
| --- | --- | ---: | ---: | ---: | --- | --- | --- |
| `M1` | `2026-12-29T12:36:00Z` | `3590.37` | `3590.37` | `0.00` | `true` | `false` | `55 / 65` |
| `M5` | `2026-12-29T12:35:00Z` | `3589.82` | `3589.82` | `0.00` | `true` | `false` | `260 / 265` |
| `M15` | `2026-12-29T12:30:00Z` | `3590.80` | `3590.80` | `0.00` | `true` | `false` | `1060 / 1063` |
| `M30` | `2026-12-29T12:30:00Z` | `3590.80` | `3590.80` | `0.00` | `true` | `false` | `1061 / 1064` |
| `H1` | `2026-12-29T12:00:00Z` | `3590.16` | `3590.16` | `0.00` | `true` | `false` | `6124 / 6127` |
| `H4` | `2026-12-29T10:00:00Z` | `3611.21` | `3611.21` | `0.00` | `true` | `false` | `27091 / 27091` |
| `D1` | `2026-12-28T22:00:00Z` | `3588.82` | `3588.82` | `0.00` | `true` | `false` | `140961 / 140961` |

*Note: Small live tick-volume differences on M1–H1 reflect ticks arriving between the sequential REST snapshot calls (`~390 ms` apart).*

### 1.2 Closed Candles (`0.00` OHLC Diff Across All `115/115` Compared Bars)

| Timeframe | Matched Closed Bars | Exact `0.00` O/H/L/C Diff | Non-Zero Price Diffs |
| --- | ---: | ---: | ---: |
| `M1` | `19` | `19` | `0` |
| `M5` | `19` | `19` | `0` |
| `M15` | `19` | `19` | `0` |
| `M30` | `19` | `19` | `0` |
| `H1` | `17` | `17` | `0` |
| `H4` | `9` | `9` | `0` |
| `D1` | `13` | `13` | `0` |
| **Total** | **`115`** | **`115`** | **`0`** |

### 1.3 Live Feed Telemetry & Prior Quote Sample

| Metric | Direct MetaRPC | City Trader Backend | Notes |
| --- | --- | --- | --- |
| Account `tradeMode` | `MRPC_ACCOUNT_TRADE_MODE_DEMO` | Verified DEMO | `ACCOUNT_TRADE_MODE=0`; `accountTradeAllowed=true`, `terminalTradeAllowed=true`, `isInvestor` absent (waived for read-only test) |
| Server / UTC offset | `MetaQuotes-Demo` / `+7200 s` | `MetaQuotes-Demo` / `Etc/GMT-2` | `SERVER_TIMEZONE_SOURCE_LIVE`; Mon–Fri `00:00–23:00` broker time confirmed via `/SymbolInfoSessionQuote` |
| Earlier quote sample (`12:20:51Z`) | `3590.18 / 3590.33` | `3590.22 / 3590.37` | Spread `0.15` exact; `-845 ms` sample skew (`$0.04` drift across different capture times — not claimed exact simultaneous parity) |
| Live feed metrics (`12:36:21Z`) | `WS /OnSymbolTick` | Socket.IO `/market` | `quoteAgeMs=127`, `avgFeedLatencyMs=479.06`, `p95FeedLatencyMs=481`, `lateClosedBarTicks=0`, `invalidTicks=0`, `duplicateTicks=1` |
| Key Levels (`XAUUSD`) | D1 `H=3643.21, L=3581.70` | `PDH=3643.21, PDL=3581.70, MLP=3612.46, DAILY_OPEN=3588.82, CDH=3624.05, CDL=3584.24` | Exact match |
| Stale / disconnect / reconnect | Not induced live | `TESTED_WITH_MOCK` | Shared cloud terminal intentionally not interrupted |
| Closed-trade journal sync | `0` closed positions (7d) | `NOT_VERIFIED_LIVE` | `TRADING_ACCOUNT_PROVIDER=MOCK` + memory mode |

## 2. Historical Root Cause Resolved

- Prior run reported `H4` open `3591.27` vs `3611.21`, `D1` open `3591.27` vs `3588.82`, `M5 12:15Z` close `3591.33` vs `3590.58` (`0.75` diff), and `lateClosedBarTicks=846`.
- Fixed by completing oldest-first `QuoteHistory/Bars` pagination before tail-slicing, computing bar finality from `getBucketCloseTimeMsc(...)`, merging backfill with buffered ticks without overwriting broker opens or double-counting volume, and adding bounded post-close reconciliation (`MARKET_CANDLE_CORRECTED`).

## 3. Safety Invariants Confirmed

- `Backend/api/.env`: `METARPC_ALLOW_TERMINAL_CREATION=false`, `METARPC_DELETE_ON_DISCONNECT=false`, `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`.
- Committed defaults: `MARKET_DATA_PROVIDER=MOCK`, `TRADING_ACCOUNT_PROVIDER=MOCK`, `METARPC_ENABLED=false`, `METARPC_ALLOW_TERMINAL_CREATION=false`, `METARPC_DELETE_ON_DISCONNECT=false`, `METARPC_DEMO_ONLY=true`, `METARPC_READ_ONLY=true`, `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`.
- Zero credentials printed or committed; zero PRs/commits/pushes/deploys performed.
