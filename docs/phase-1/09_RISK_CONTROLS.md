# 09 — Risk Controls, Trading Safety Truth Table & Owner Review

| Control | Default | Hard Server Limit / Rule |
| --- | --- | --- |
| `defaultVolume` | `0.01` lot | Configurable per account |
| `maxVolume` | `0.10` lot | User cannot exceed `TRADING_MAX_LOT_DEFAULT` (`EaBridgeService.updateRiskLimits`) |
| `maxOpenPositions` | `3` | Checked against synced open positions before queueing `OPEN_MARKET` |
| `maxPendingOrders` | `3` | Checked against synced pending orders before queueing `PLACE_PENDING` |
| `requireStopLoss` | `true` | Blocks open/pending orders without valid SL distance (`stopsLevel * point`) |
| `requireTakeProfit` | `false` | Optional; validated when supplied |
| `maxDeviationPoints` | `30` | Capped server-side by `riskLimit.maxDeviationPoints` |
| `perAccountEmergencyStop` | `false` | Blocks new commands for that account (`503`); does not auto-close positions |
| Global Emergency Stop | Durable PG (`system_settings`) | Checked inside 14-point gate (`503`); fails closed on DB error |

## Trading Safety Flag Truth Table (End-to-End Audit)

| Flag / Control | Where Checked | Required for EA Demo Execution? | Behavior if False / Missing / Active | Behavior on `REAL` / `CENT_LIVE` / `CONTEST` / `UNKNOWN` |
| --- | --- | --- | --- | --- |
| `GLOBAL_TRADING_ENABLED` | `TradeSafetyService` (legacy/live accounts); **NOT** checked by `EaBridgeService` | **No (Owner Review Required)** | Blocks legacy/live execution (`403 LIVE_TRADING_BLOCKED`); **does NOT block EA Demo today** | Always blocked when `false` |
| `LIVE_TRADING_ENABLED` | `TradeSafetyService` (live guard); Joi schema | Must stay **`false`** | Blocks live execution (`403`) | Always blocked when `false` |
| `EA_CONNECTOR_ENABLED` | `EaBridgeService.assertEaConnectorEnabled()` + `EaAuthGuard` + 14-point gate | **`true`** | Blocks enrollment, heartbeat, poll & order queue (`503`) | Still blocked (`403`) |
| `EA_DEMO_ONLY` | Joi pinned `valid(true)` + 14-point gate | **`true`** (cannot be `false`) | Refuses boot / blocks execution (`503`) | Always blocked (`403`) |
| `EA_DEMO_TRADING_ENABLED` | 14-point gate (`assertEligibleForDemoExecution`) | **`true`** | Blocks order queueing (`503 TRADING_DISABLED`) | Always blocked (`403`) |
| `demoExecutionAuthorized` | `account_connections.demo_execution_authorized` (default `false`) | **`true`** (admin-granted) | Blocks execution (`403`) — read-only DEMO allowed | Cannot be granted to non-DEMO (`403`) |
| `trading:execute:ea-demo` | `EaTradingController` `@Permissions` + 14-point gate | **`true`** (NOT on `USER`) | Blocks execution (`403`); `EaBridgeConnector` no longer mints it silently | Always blocked (`403`) |
| Global Emergency Stop | `EmergencyStopService.getAuthoritativeState()` | Must be **`false`** | Blocks execution (`503`); DB/malformed error fails closed (`active: true`) | Always blocked (`503`) |
| Per-Account Emergency Stop | `trading_risk_limits.per_account_emergency_stop` | Must be **`false`** | Blocks execution for that account (`503`) | Always blocked (`503`/`403`) |

## Reported Ambiguity for Owner Review

- **`GLOBAL_TRADING_ENABLED=false` Conflict:** Phase 1 keeps `GLOBAL_TRADING_ENABLED=false` and `LIVE_TRADING_ENABLED=false` while permitting explicitly authorized **DEMO** EA execution via `EA_DEMO_TRADING_ENABLED=true`. However, UI safety text displays `GLOBAL_TRADING_ENABLED=false`, which can mislead operators into thinking it acts as a master kill-switch for EA Demo too.
- **Recommended Owner Decision:** Keep `GLOBAL_TRADING_ENABLED=false` strictly for Live/legacy accounts (and clarify UI wording to state *Live trading disabled; Demo EA controlled separately by `EA_DEMO_TRADING_ENABLED` + Emergency Stop*), **OR** introduce a separate explicit `MASTER_KILL_SWITCH` if global env halting is desired across both Live and Demo. No existing safety control was weakened or bypassed.

All calculations use **`Decimal.js`**. Automated strategy execution is **disabled** — all actions require explicit manual confirmation (`confirm: true`).
