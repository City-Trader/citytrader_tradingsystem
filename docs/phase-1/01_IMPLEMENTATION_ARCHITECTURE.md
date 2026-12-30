# 01 — Phase 1 Implementation Architecture

- **Worktree:** `C:/Users/USER/OneDrive/Desktop/citytrader-phase1-ea-demo` (`feat/phase-1-xauusd-ea-demo` from `8bb2236c0bd53e3c3335de2bb00f2b8b275d4dac`)
- **Preserved:** NestJS 11 modular monolith, Next.js 16 App Router, PostgreSQL 16 + Prisma 6.19.3, Redis 7 / BullMQ, Socket.IO, `EmergencyStopModule`, `CredentialVaultService`, existing `MOCK` & read-only `METARPC` providers.
- **Deferred:** Cloud MT5 (`MetaAPI`, `MetaRPC` trading, Master Password cloud storage, per-user cloud terminal provisioning).

```mermaid
flowchart TB
  subgraph Client["Next.js 16 Homepage (/)"]
    DASH["GoldDashboard (XAUUSD Market Overview)\nChart · Gold Snapshot · Account Summary · Positions"]
    EAUI["EaDemoTradingSection (New on /)\nDEMO ONLY · Enroll · Market/Pending · Positions · History · Stop"]
  end
  subgraph API["NestJS 11 Backend"]
    META["MetaRpcMarketDataProvider\n(Ownership-aware disconnect + startup retry)"]
    REG["TradingConnectorRegistry\n(Per-account adapter dispatch)"]
    EAGW["EaGatewayController (/api/v1/ea-bridge/*)\nEaAuthGuard: Token Hash + HMAC-SHA256 + Nonce"]
    EAAPI["EaTradingController (/api/v1/ea/*)\nJWT + RBAC (trading:execute:ea-demo)"]
    EASVC["EaBridgeService\n14-Point Demo Gate · Lock · Idempotency · Reconcile"]
    EVAL["EaValidationService\nXAUUSD-Only · DEMO-Only · Decimal.js Risk"]
    STOP["EmergencyStopModule (Global + Per-Account)"]
  end
  subgraph MT5["User-Owned MT5 DEMO Terminal"]
    EA["CityTraderConnector.mq5 / .ex5\nACCOUNT_TRADE_MODE_DEMO verified"]
  end
  DASH --> META
  EAUI --> EAAPI
  EAAPI --> EASVC
  EASVC --> EVAL
  EASVC --> STOP
  REG --> EASVC
  EAGW <-->|"HTTPS + HMAC-SHA256"| EA
  EAGW --> EASVC
```

## Key Source Modules

- Stability: `Backend/api/src/broker/providers/metarpc-market-data.provider.ts`, `Backend/api/src/market-data/market-data.service.ts`, `Backend/api/src/common/logging/log-redaction.ts`.
- Connector Registry: `Backend/api/src/broker/interfaces/trading-connector.interface.ts`, `Backend/api/src/broker/trading-connector.registry.ts`.
- EA Bridge: `Backend/api/src/ea-bridge/` (`ea-crypto.util.ts`, `ea-validation.service.ts`, `ea-auth.guard.ts`, `ea-bridge-repository.interface.ts`, `memory-ea-bridge.repository.ts`, `prisma-ea-bridge.repository.ts`, `ea-bridge.service.ts`, `ea-bridge.connector.ts`, `ea-bridge.controller.ts`, `ea-bridge.module.ts`).
- MQL5 EA: `MT5/CityTraderConnector/CityTraderConnector.mq5` + `Include/*.mqh` -> `CityTraderConnector.ex5`.
- Frontend: `Frontend/src/lib/endpoints/ea-demo.ts`, `Frontend/src/components/ea-demo/ea-demo-trading-section.tsx`, `Frontend/src/components/market/GoldDashboard.tsx`, `Frontend/src/components/market/dashboard-view.tsx`.
