# 14 — Known Limitations (Phase 1)

1. **No Live Broker MT5 Terminal Execution Yet:** Actual MT5 Demo execution tests (items 9–21, 23, and live-terminal portion of 25 in `11_DEMO_TEST_RESULTS.md`) require a trader-attached MT5 Demo terminal and are honestly marked `Blocked` / `Not tested`.
2. **No Local PostgreSQL 16 / Redis 7 on Audit Host:** Docker Desktop engine was stopped locally. Fresh schema assertions and the isolated `8bb2236` upgrade migration test are wired into `.github/workflows/ci.yml` and ready to execute on GitHub CI.
3. **`GLOBAL_TRADING_ENABLED=false` Ambiguity (Owner Review Pending):** `EaBridgeService` gates EA Demo execution via `EA_DEMO_TRADING_ENABLED` + `EA_DEMO_ONLY=true` + durable Emergency Stop rather than `GLOBAL_TRADING_ENABLED` (which remains `false` for Live/legacy accounts). See `09_RISK_CONTROLS.md` for recommended owner decision.
4. **EA Restart Crash Window (At-Most-Once Safety):** `Reconciliation.mqh` persists `commandId` to account-scoped `seen_<login>_<hash12>.txt` *before* `OrderSend()`, and the backend never auto-resends `SENT` commands. If a crash occurs mid-flight, the command remains `SENT`/`UNKNOWN` until authoritative reconciliation checks broker state.
5. **Broker Symbol Mapping on Initial Load:** `PositionsExposurePanel` receives `authorizedBrokerSymbol` from `EaDemoTradingSection`'s verified `fetchEaConnection()` call; if `fetchEaConnection()` fails transiently, only canonical `XAUUSD` matches (failing closed against unverified aliases).
6. **Cloud MT5 Deferred:** `MetaApi`, `MetaRPC` trading, Master Password storage, and per-user cloud terminals are intentionally excluded.
7. **No 2FA/TOTP Yet:** Standard `USER` cannot execute EA Demo orders (`trading:execute:ea-demo` is restricted to explicit privileged grants + per-account `demoExecutionAuthorized`).
8. **MQL5 JSON Control Characters:** `CT_JsonEscape()` escapes `"`, `\`, `\n`, `\r`, `\t` (other ASCII control bytes `< 0x20` are not yet hex-escaped).
9. **Margin Pre-Check Approximation:** Conservative 1:500 notional estimate fails obvious over-allocations early; MT5 broker remains authoritative at `OrderSend()`.
10. **Single-Command Poll Batch:** `CommandPolling.mqh` processes 1 command per timer tick (`limit=1`) intentionally to avoid blocking the MT5 terminal thread.
