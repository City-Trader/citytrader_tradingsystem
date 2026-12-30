# 13 — Deployment Guide (Phase 1 — Manual Only, Not Auto-Deployed)

> **Do NOT deploy automatically.** Keep `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, and `EA_DEMO_ONLY=true`.

## 1. Apply Additive Database Migration (Staging First)

1. Back up PostgreSQL before migrating.
2. Run `pnpm --filter @bui-help/database db:migrate` to apply `20261230180000_phase1_ea_demo_bridge`.

## 2. Environment Variables (API + Worker)

```env
EA_CONNECTOR_ENABLED=true
EA_DEMO_ONLY=true
EA_DEMO_TRADING_ENABLED=false # Flip true ONLY for authorized Demo testing
EA_TOKEN_TTL_DAYS=90
EA_ENROLLMENT_TTL_MIN=15
EA_COMMAND_POLL_INTERVAL_MS=2000
EA_HEARTBEAT_INTERVAL_MS=10000
EA_HEARTBEAT_STALE_MS=45000
EA_REQUIRE_HTTPS=true
EA_REQUIRE_HMAC=true
EA_REQUIRE_NONCE=true
XAUUSD_TRADING_ENABLED=true
TRADING_REQUIRE_STOP_LOSS=true
TRADING_DEFAULT_LOT=0.01
TRADING_MAX_LOT_DEFAULT=0.10
TRADING_MAX_POSITIONS_DEFAULT=3
TRADING_MAX_PENDING_ORDERS_DEFAULT=3
GLOBAL_TRADING_ENABLED=false
LIVE_TRADING_ENABLED=false
```

## 3. Stability Note for MetaRPC

After deploying the Milestone 1 `MetaRpcMarketDataProvider.disconnect()` fix, future API container restarts will close only the local WS stream (`closeChannelOnly()`) and will **no longer** send `GET /Disconnect` to a preconfigured shared `METARPC_TERMINAL_ID`.
