# City Trader — MetaRPC & MT5 Bridge Comparison Report

> **Verification Status:** `BLOCKED_AWAITING_SDK_LICENSE` (MetaRPC) | `BLOCKED_AWAITING_AUTHORIZED_DEMO_ACCOUNT` (Local Python MT5 Bridge)
>
> **No real MetaRPC terminal has been created, no live broker account has been read, and no real quotes or candles have been captured.** All Phase 6.1B verification performed so far is mock-based (`MetaRpcReadOnlyClient` test doubles) plus unit tests (`Backend/mt5-bridge/test_bridge.py`).

## 1. Live Gate 0 Check Results (`2026-12-29`)

| Path | Result | Observed Evidence |
| --- | --- | --- |
| **MetaRPC `NodeMT5` SDK license check** | `BLOCKED_AWAITING_SDK_LICENSE` | `https://api.github.com/repos/MetaRPC/NodeMT5` reports `license: null`; root files omit `LICENSE` (commit `fe80dbe9ced1fbec16a1c60d3ecd58ee19fde0b2`, `2026-12-17T04:59:53Z`) despite `package.json` stating `"license": "MIT"`. Package **not** installed or vendored. |
| **MetaRPC REST discovery** | Verified docs-only | `https://mt5.mrpc.pro/` returns HTTP `200` (interactive console with Postman export); `/swagger/v1/swagger.json` & `/openapi.json` return `404`. Console warns empty API key starts a 6-hour trial terminal — City Trader rejects empty `MRPC_API_KEY`. |
| **Local Python MT5 Bridge (`Backend/mt5-bridge/`)** | `BLOCKED_AWAITING_AUTHORIZED_DEMO_ACCOUNT` | `MetaTrader5` package installed; only `C:\Program Files\MetaTrader 5 EXNESS\terminal64.exe` exists locally (no Lirunex terminal). `mt5.initialize(path=...)` returned `(-6, 'Terminal: Authorization failed')`. No account/price data read. |

## 2. Pre-PoC Briefing (Required Owner Approval Before Starting Any MetaRPC Terminal)

| Item | Proposed Value / Procedure |
| --- | --- |
| **Proposed broker & demo server** | Owner to choose one authorized **DEMO** server (e.g., Lirunex Demo or `MetaQuotes-Demo`). **Any `REAL`, `CONTEST`, or `UNKNOWN` account is strictly rejected.** |
| **Authentication method** | `MRPC_API_KEY` + broker **DEMO** login + **investor (read-only) password** (`METARPC_DEMO_ONLY=true`, `METARPC_READ_ONLY=true`). |
| **Exact terminal creation method** | Single `MT5Service.connect(ConnectOptions)` (`ConnectEx`) with deterministic UUID v5 (`deriveDeterministicTerminalGuid(server, login)`) and `METARPC_TERMINAL_ID` reused across restarts. `MT5Account.openDemoAccount()` is **never** called. |
| **Estimated total cost** | Public `mrpc.pro` pricing (~$4/terminal/month pay-as-you-go, ~$0.0056/hr, $0 base minimum; optional ~$3/mo Dedicated CID not needed for PoC). A **1-hour PoC** is estimated `< $0.05` (confirm live billing in `mrpc.pro` portal first). |
| **Maximum test duration** | **60 minutes** (`METARPC_TERMINAL_EXPIRATION_MIN=60`; `0` infinite rejected). |
| **Terminal expiration behavior** | Auto-expires at 60 minutes if disconnect is missed. |
| **Reconnect behavior** | Single-owner Redis lock (`MetaRpcTerminalLockService`, fail-closed on Redis outage); bounded retry (`METARPC_MAX_RECONNECT_ATTEMPTS=10`); exponential backoff with `±20%` jitter capped at `METARPC_RECONNECT_MAX_MS` (`30s`); emits `reconnected: true` to backfill via `CandlesService.reconcileSymbolSeries()`. |
| **Cleanup procedure** | `disconnect(true)` only for a temporary PoC terminal (never deletes a shared pre-existing `METARPC_TERMINAL_ID`); confirm `0` active billable terminals in `mrpc.pro` portal. |

## 3. Parity Comparison Table (To Be Populated After Authorized Demo Connectivity)

| Metric | MT5 Terminal Reference | City Trader Backend | Delta / Status |
| --- | --- | --- | --- |
| Account `tradeMode` | `DEMO` (investor password) | `PENDING_DEMO_ACCESS` | `BLOCKED` |
| Broker server & `utcServerShiftMinutes` | `PENDING_DEMO_ACCESS` | `PENDING_DEMO_ACCESS` | `BLOCKED` |
| XAUUSD Bid / Ask / Spread | `PENDING_DEMO_ACCESS` | `PENDING_DEMO_ACCESS` | `BLOCKED` |
| Finalized candles (`M1`–`D1`) | `PENDING_DEMO_ACCESS` | `PENDING_DEMO_ACCESS` | `BLOCKED` |
| Stale / disconnect transition | Stream stop test | `TESTED_WITH_MOCK` | `BLOCKED` (live) |
| Reconnect backfill | Stream resume test | `TESTED_WITH_MOCK` | `BLOCKED` (live) |
| Closed history (`PositionsHistory`) | Sample demo trades | `TESTED_WITH_MOCK` | `BLOCKED` (live) |
| Observation delivery latency | `PENDING_DEMO_ACCESS` | `PENDING_DEMO_ACCESS` | `BLOCKED` |

## 4. Safety Invariants Confirmed

- `MARKET_DATA_PROVIDER=MOCK` & `TRADING_ACCOUNT_PROVIDER=MOCK` (committed defaults)
- `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`
- `METARPC_ENABLED=false`, `METARPC_ALLOW_TERMINAL_CREATION=false`, `METARPC_DEMO_ONLY=true`, `METARPC_READ_ONLY=true`
- Windows Python MT5 Bridge (`Backend/mt5-bridge/`) preserved untouched (`3/3` tests PASS).
