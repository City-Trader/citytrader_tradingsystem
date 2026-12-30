# City Trader — MT5-to-WebApp Price Comparison Report

**Date:** 2026-12-29
**Real Broker Verification Status:** **`BLOCKED_AWAITING_AUTHORIZED_DEMO_ACCOUNT`**

## 1. Current Blocker & Safety Decision

- Installed terminal path: `C:\Program Files\MetaTrader 5 EXNESS\terminal64.exe` (`MetaTrader5` Python package installed and working).
- Connected account classification check returned **`REAL`** (`trade_mode_code: 2`, `<private-REAL-server-redacted>`, `terminal_trade_allowed: False`).
- **Action taken:** Per the demo-only authorization policy, the Python MT5 bridge (`port 8090`) and `MT5_BRIDGE` NestJS server (`port 4000`) were **stopped immediately**. We do **not** connect to the `REAL` MT5 account for ongoing testing.
- **Lirunex terminal:** Not installed on this machine.
- **Default provider preserved:** `MARKET_DATA_PROVIDER=MOCK` (`GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, `tradeExecution=false`).

## 2. Timestamp Audit (MQL5 Official Documentation)

- Official MQL5 documentation specifies that `MetaTrader5` Python functions (`copy_rates_from_pos`, `symbol_info_tick`) store tick and bar open times in **UTC** without local shift.
- Because some broker servers populate numeric epochs in server-local time (e.g. EET/EEST UTC+2/+3), `MT5_BROKER_TZ_OFFSET_HOURS` remains configurable in `Backend/mt5-bridge/.env` and **must be verified** against live `tick.time` vs system UTC before applying any offset. Session timezone boundaries remain separated from raw event timestamps.

## 3. Historical Note on Earlier Read-Only Sanity Probe

During initial setup before `trade_mode_code` gating halted attachment to the `REAL` terminal, a brief read-only check confirmed the bridge architecture parses real 3-digit `XAUUSDc` quotes and completed `M5` bars (`0.000` OHLC diff on closed bars). That session was immediately stopped because `trade_mode_code` was `2` (`REAL`).

**Official demo-account verification remains `BLOCKED_AWAITING_AUTHORIZED_DEMO_ACCOUNT`** until an authorized `DEMO` account (`trade_mode_code: 0` — Exness Trial or Lirunex Demo) is logged into the terminal.
