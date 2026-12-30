# Broker Integration Architecture

## Status Summary

> **Official Lirunex API access has NOT been confirmed.** Do not invent undocumented endpoints, auth flows, or assume redistribution rights.

| Provider | Role | Status (Phase 1–2) | Real Credentials? |
| --- | --- | --- | --- |
| `MOCK` (`MockMarketDataProvider`) | Local development & frontend MVP feed | **Implemented & Active (Default)** | Not required (synthetic data, strictly labeled `MOCK`) |
| `LIRUNEX_OFFICIAL` (`LirunexMarketDataProvider`) | Official Lirunex partner/market-data API | **Interface Boundary Only (`NOT_CONFIGURED`)** | Pending written Lirunex API docs & permission |
| `METAAPI` (`MetaApiMarketDataProvider`) | Cloud MT5 API alternative | **Interface Boundary Only (`NOT_CONFIGURED`)** | Pending Lirunex server support check, pricing & API token |
| `MT5_BRIDGE` (`MT5BridgeMarketDataProvider`) | Optional Windows VPS Python MT5 adapter | **Interface Boundary Only (`NOT_CONFIGURED`)** | Pending dedicated Windows VPS, authorized feed account & written redistribution approval |

## Provider-Independent Interfaces

All broker integrations are split into three strictly independent provider contracts under `Backend/api/src/broker/interfaces/`:

1. **`MarketDataProvider`** (`MARKET_DATA_PROVIDER` token)
   - Capabilities (`realtimeTicks`, `historicalCandles`, `symbolSpecs`, `tradingSessions`, `isSimulated`)
   - Lifecycle (`connect`, `disconnect`, `getHealth`)
   - Data streams (`subscribeTicks`, `unsubscribeTicks`, `onTick`, `onStatusChange`)
   - Queries (`getSymbols`, `getLatestQuote`, `getHistoricalCandles`, `getTradingSession`)
2. **`IBVerificationProvider`** (`IB_VERIFICATION_PROVIDER` token — Phase 3)
   - `verifyAccount(input)` returning `VERIFIED | PENDING | REJECTED | UNAVAILABLE` with evidence reference
   - Falls back strictly to `MANUAL_ADMIN_REVIEW` when no authorized partner API exists
3. **`TradingAccountProvider`** (`TRADING_ACCOUNT_PROVIDER` token — Phase 5)
   - Account summary, open positions, pending orders, trading history
   - Single/bulk modify TP/SL, close position (explicitly demo-gated; live trading disabled by default)
   - Reconciliation lookup by ticket/deal/comment for ambiguous broker responses
4. **`EconomicCalendarProvider`** (`ECONOMIC_CALENDAR_PROVIDER` token — Phase 6)
   - Normalized event fetching (e.g., Trading Economics once licensed)

## Why Market Data, IB Verification, and Trading Are Separated

- **A shared market-data feed account cannot authorize trades on member accounts.**
- **IB verification confirms membership only — it never grants permission to read or execute trades on a user's MT5 account.**
- Each provider can be swapped independently (e.g., official feed for market data + manual admin review for IB + MetaApi for demo trading) without modifying domain services.

## Capability Flags & Honesty Contract

Every provider reports a `ProviderCapabilities` object exposed via `GET /api/v1/market/status`:

```json
{
  "provider": "MOCK",
  "brokerServer": "MOCK-DEMO-01",
  "connectionState": "MOCK",
  "isSimulated": true,
  "capabilities": {
    "realtimeTicks": true,
    "historicalCandles": true,
    "symbolSpecs": true,
    "tradingSessions": true,
    "ibApiVerification": false,
    "liveTrading": false
  },
  "dataRedistributionNote": "Simulated local development feed; do not present as live broker prices."
}
```

## Optional MT5 Python Bridge Evaluation (`apps/mt5-bridge`)

- **Role**: Optional external Windows-only microservice running MetaTrader5 terminal + official `MetaTrader5` Python package.
- **Keep NestJS as the main backend.** Python only normalizes MT5 ticks/bars and forwards them over mutually authenticated internal TLS/WebSocket or Redis/HTTP with HMAC signing.
- **Constraint**: MetaTrader5 Python package requires Windows OS and a running MT5 terminal on a VPS.
- **Legal/Risk Prerequisite**: Confirm with Lirunex in writing before redistributing quotes/bars from any terminal account to multiple community members.
- **Status**: Deferred until Phase 5 / Lirunex authorization decision.

## Open Questions for Lirunex

1. Does Lirunex provide an official Partner/IB API for account verification? Is sandbox access available?
2. Does Lirunex offer an official authorized market-data API (FIX, REST, WebSocket, or MT5 Manager API), and what are its licensing, rate limits, and redistribution terms?
3. What symbol naming conventions apply across Standard, Cent, Demo, and Live servers (e.g. `XAUUSD`, `XAUUSD.m`, `XAUUSDc`)?
4. What server timezone and DST transition schedule do Lirunex MT5 servers use (for accurate Daily candle / PDH / PDL / MLP boundaries)?
5. What authorized mechanism is permitted for users to connect and manage their own MT5 accounts (e.g. OAuth/API vs MetaApi vs approved bridge)?
6. What fees, SLA, data retention rules, user consent text, and security review requirements apply?

## Phase 5 Parallel Connectivity Research Summary (2026-12-29)

1. **Official Lirunex Connectivity:**
   - Lirunex runs the LX Royal IB Programme and provides FIX API access on individual institutional onboarding. No public REST/MT5 Manager/IB Partner API documentation is available; written specs and credentials must be requested directly from Lirunex support or partnership management.
2. **MetaApi Cloud (`metaapi.cloud-sdk`):**
   - Native TypeScript/Node.js SDK running on Linux VPS / Railway / Render without Windows.
   - Core trade/account methods: `getAccountInformation`, `getPositions`, `modifyPosition`, `closePosition` after `waitSynchronized()`.
   - Uses CPU-credit (`429` retry metadata) and per-account streaming credit buckets on a paid subscription model. Surfaces `NotSynchronizedError`, `TradeError` (`numericCode`/`stringCode`), `TooManyRequestsError`, and `ValidationError`/`NotFoundError`.
   - Before adoption: confirm Lirunex server support, current pricing, streaming volume, and redistribution terms.
3. **Optional MT5 Python Bridge (`MetaTrader5` package):**
   - Windows-only IPC bridge requiring a running MT5 desktop terminal on a Windows VPS (`initialize()`, `account_info()`, `positions_get()`, `copy_ticks_from()`, `order_check()`, `order_send()`).
   - Must validate `trade_stops_level`, `trade_freeze_level`, and `digits` rounding for `TRADE_ACTION_DEAL` / `TRADE_ACTION_SLTP` to avoid `retcode 10016` (`TRADE_RETCODE_INVALID_STOPS`) and `10013` (`TRADE_RETCODE_INVALID_REQUEST`).
   - Requires written broker redistribution permission before sharing quotes across City Trader members, plus per-account terminal isolation for multi-user trading.

Phase 5 implements `MockTradingAccountProvider` (`MOCK`, `isSimulated: true`, `supportsLiveTrading: false`) alongside unconfigured boundaries `LirunexTradingAccountProvider`, `MetaApiTradingAccountProvider`, and `MT5BridgeTradingAccountProvider` (all returning `503 PROVIDER_NOT_CONFIGURED`).
