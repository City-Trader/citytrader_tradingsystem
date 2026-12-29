# City Trader — MetaRPC PoC & Comparison Report (Pre-PoC)

> **Verification Status:** `BLOCKED_AWAITING_LICENSE_AND_DEMO_APPROVAL`
>
> **No real MetaRPC terminal has been created, no broker account has been connected, and no live quotes or candles have been fetched yet.** All Phase 6.1 verification performed so far is **mock-based** (`MetaRpcReadOnlyClient` test doubles).

## 1. Pre-PoC Briefing (Required Owner Approval Before Starting Any Terminal)

| Item | Proposed Value / Procedure |
| --- | --- |
| **Proposed broker & demo server** | Owner to choose one authorized **DEMO** server (e.g., Lirunex Demo or `MetaQuotes-Demo` for initial SDK parity testing). **Exness REAL account (`trade_mode_code: 2`) is strictly prohibited.** |
| **Authentication method** | `MRPC_API_KEY` + broker **DEMO** login + **investor (read-only) password** (`METARPC_DEMO_ONLY=true`, `METARPC_READ_ONLY=true`). |
| **Exact terminal creation method** | Single `MT5Service.connect(ConnectOptions)` call using `/mt5_term_api.Connection/ConnectEx` with deterministic UUID v5 (`deriveDeterministicTerminalGuid(server, login)`) and `METARPC_TERMINAL_ID` reused across restarts. `MT5Account.openDemoAccount()` is **never** called. |
| **Estimated total cost** | Based on public `mrpc.pro` pricing reviewed on `2026-12-29` (~$4/terminal/month pay-as-you-go, ~$0.0056/hour, $0 base minimum; optional ~$3/month Dedicated CID not required for PoC). A **1-hour PoC** is estimated at `< $0.05` (or $0 if using the portal's limited ~6-hour sandbox trial). **Owner must confirm live billing in the `mrpc.pro` portal before approval.** |
| **Maximum test duration** | **60 minutes** (`METARPC_TERMINAL_EXPIRATION_MIN=60`; `0` infinite lifetime rejected by env validation). |
| **Terminal expiration behavior** | Auto-expires at 60 minutes if disconnect is missed; avoids runaway overnight billing. |
| **Reconnect behavior** | Single-owner Redis lock (`MetaRpcTerminalLockService`) prevents duplicate connections across API instances; exponential backoff capped at `METARPC_RECONNECT_MAX_MS` (`30s`); emits `reconnected: true` to backfill missed bars via `CandlesService.reconcileSymbolSeries()`. |
| **Cleanup procedure** | Call `disconnect(true)` (`deleteOnDisconnect=true`) only on the temporary PoC terminal created for testing (never deletes a shared pre-existing `METARPC_TERMINAL_ID`), verify `0` active billable terminals in the `mrpc.pro` portal, and rotate/revoke temporary PoC credentials if desired. |

## 2. Current Blockers

1. **SDK license discrepancy (`SDK_LICENSE_REVIEW_REQUIRED`):** `MetaRPC/NodeMT5` `package.json` declares `"license": "MIT"`, but GitHub API returns `license: null` and there is no root `LICENSE` file in commit `fe80dbe9ced1fbec16a1c60d3ecd58ee19fde0b2`. Package has **not** been installed, vendored, or bundled.
2. **Owner billing & terminal approval:** `METARPC_ENABLED=false`, `METARPC_ALLOW_TERMINAL_CREATION=false`.
3. **Authorized demo credentials & server choice:** Not supplied yet (must be provided out-of-band, never in chat/Git).
4. **Market-data redistribution permission:** Required before streaming real broker prices to City Trader WebApp members.

## 3. Planned Parity Comparison Table (To Be Populated After Approved Demo PoC)

| Metric | MT5 Terminal Reference | City Trader Backend (`METARPC`) | Delta / Notes |
| --- | --- | --- | --- |
| Account `tradeMode` | `DEMO` (investor password) | `PENDING_POC` | Must reject `REAL` / `CONTEST` / `UNKNOWN` |
| Broker server & `utcServerShiftMinutes` | `PENDING_POC` | `PENDING_POC` | Verify explicit `timeUtc` availability |
| XAUUSD Bid / Ask / Spread | `PENDING_POC` | `PENDING_POC` | Compare matching `time_msc` |
| Finalized candles (`M1`–`D1`) | `PENDING_POC` | `PENDING_POC` | Verify OHLC + boundary alignment + DST safety |
| Stale / disconnect detection | Stream stop test | `PENDING_POC` | Must leave `LIVE` → `DELAYED` / `STALE` / `DISCONNECTED` |
| Reconnect backfill | Stream resume test | `PENDING_POC` | Zero `MOCK` mixing |
| Closed history (`PositionsHistory`) | Sample demo closed trades | `PENDING_POC` | Verify `openTime` filter & fee fields vs `DealsHistory` |
| Average quote latency | `PENDING_POC` | `PENDING_POC` | Measure over PoC window |

## 4. Safety Invariants Confirmed

- `MARKET_DATA_PROVIDER=MOCK` (default)
- `GLOBAL_TRADING_ENABLED=false`
- `LIVE_TRADING_ENABLED=false`
- `tradeExecution=false`
- Windows Python MT5 Bridge (`Backend/mt5-bridge/`) preserved untouched as an independent option.
