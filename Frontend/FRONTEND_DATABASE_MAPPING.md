# City Trader — Frontend Database Mapping & Architecture Boundaries

## 1. Required System Architecture

```mermaid
flowchart LR
  FE["Next.js Frontend (Frontend/)"] -->|HTTPS REST + WSS Socket.IO| API["NestJS Backend API (Backend/api)"]
  API -->|Prisma Client| DB[("PostgreSQL 16")]
  API -->|Cache / PubSub / Locks / Rate Limit| REDIS[("Redis 7 + BullMQ")]
  API -->|Read-Only REST/WS| MRPC["MetaRPC (Optional DEMO)"]
  API -->|Read-Only HMAC HTTP| MT5B["Python MT5 Bridge (Optional)"]
  API -->|Optional Bot API| TG["Telegram Bot API"]
```

### Strictly Forbidden in `Frontend/`

The Next.js application (`Frontend/`) must **never** directly access, import, bundle, or store:

- PostgreSQL connection strings (`DATABASE_URL`) or SQL drivers
- `@bui-help/database` or Prisma Client
- Redis (`REDIS_URL`, `ioredis`, BullMQ)
- MetaRPC credentials (`MRPC_API_KEY`, `METARPC_TERMINAL_ID`, `METARPC_LOGIN`, `METARPC_INVESTOR_PASSWORD`)
- MT5 passwords or Python bridge HMAC secrets (`MT5_BRIDGE_HMAC_SECRET`)
- Telegram Bot tokens / webhook secrets (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`)
- SMTP credentials (`SMTP_*`)
- JWT signing secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`), encryption keys (`CREDENTIAL_ENCRYPTION_KEY`), or `METRICS_TOKEN`

All data flows strictly through NestJS REST API (`/api/v1/*`) and Socket.IO (`/market`, `/account`, `/signals`, `/notifications`).

---

## 2. Prisma Models Mapped Through Backend APIs (All 37 Models)

Source of truth: `database/prisma/schema.prisma` (7 migrations through `20261229170000_phase6_1_metarpc_provider`).

| Domain | Prisma Models | Exposed Backend API Prefix | Frontend Feature / Route |
| --- | --- | --- | --- |
| Identity & Sessions | `User`, `Role`, `UserRole`, `RefreshSession`, `EmailVerificationChallenge`, `PasswordResetChallenge` | `/auth/*`, `/users/me*`, `/admin/users` | Auth, Profile, Sessions, Admin Users |
| Legacy IB (Deprecated) | `IBVerification`, `IBVerificationReview` | `/ib/*` (deprecated), `/admin/ib-verifications*` | Admin Legacy Archive only (not required for users) |
| Broker & Market Specs | `BrokerServer`, `BrokerAccount`, `Symbol`, `Candle` | `/symbols*`, `/candles`, `/quotes`, `/market/status`, `/accounts*` | Charts, Symbols, Risk Specs, Accounts |
| Key Levels & Indicators | `Candle` (+ Redis cache) | `/key-levels*`, `/indicators*` | Chart Overlays & Technical Indicators |
| Signals & Strategies | `SignalStrategyVersion`, `Signal`, `SignalLifecycleEvent`, `SignalOutboxEvent` | `/signals*`, `/admin/strategies*` | VIP Signals & Admin Strategy Registry |
| Positions & Trade Manager | `PositionSnapshot`, `TradeAction`, `TradeActionItem` | `/accounts/{id}/{positions,exposure,history,bulk-actions*,breakeven-policy/*}` | Positions, Exposure, `MOCK` Bulk TP/SL Simulator |
| Economic Calendar | `EconomicEvent` | `/economic-calendar/*` | Economic Calendar & Admin Manual Sync |
| Notifications & Alerts | `Notification`, `NotificationPreference`, `NotificationDelivery`, `NewsAlertRule` | `/notifications/*` *(no CRUD controller for `NewsAlertRule` yet)* | Notification Bell, Drawer, Preferences |
| Telegram | `TelegramAccount`, `TelegramLinkChallenge`, `TelegramUpdateReceipt` | `/telegram/{link,status}` (`/webhook` is backend-only) | Settings → Telegram Linking |
| VIP Membership | `Membership`, `MembershipHistory`, `MembershipSyncAttempt` | `/membership/{me,status}`, `/admin/memberships*` | VIP Membership & Admin Approvals |
| Trading Journal | `JournalEntry`, `JournalImportJob`, `JournalImportItem` | `/journal/{entries*,import*,export}` | Journal CRUD, CSV & Broker-History Import |
| Analytics | `AnalyticsSnapshot` (+ `JournalEntry`) | `/analytics/*` | Performance Overview, P&L Curve, Drawdown, Breakdowns |
| Background Jobs | `BackgroundJobOutbox` (+ BullMQ in Redis) | `/admin/jobs/*` | Admin Job Monitor |
| Audit & Safety | `AuditLog`, `SystemSetting` | `/admin/audit-logs`, `/trading/safety-status`, `/admin/trading/emergency-*` | Admin Audit Logs & Global Emergency Stop |

---

## 3. Data Isolation & Backend Change Requests

- **Provider isolation:** `Candle`, Redis quote caches, and `SymbolSpecCache` key records by `(provider, brokerServer, terminalScopeHash, symbol)` so `MOCK`, `MT5_BRIDGE`, and `METARPC` data never mix.
- **Tenant isolation:** Every owned resource (`BrokerAccount`, `PositionSnapshot`, `TradeAction`, `JournalEntry`, `JournalImportJob`, `Notification`, `TelegramAccount`, `Membership`) is scoped by `userId` in backend services and returns `404` on cross-tenant access attempts.
- **Missing Backend APIs (Backend CR Required):**
  1. `PATCH /api/v1/admin/users/{id}/roles` and `PATCH /api/v1/admin/users/{id}/status` — permissions (`roles:manage`, `users:manage`) exist in `ROLE_PERMISSIONS`, controller endpoints do not.
  2. `/api/v1/news-alerts/rules` CRUD — Prisma model `NewsAlertRule` exists without an HTTP controller.
  3. Frontend CI job in `.github/workflows/ci.yml` (`npm ci`, lint, typecheck, `next build` in `Frontend/`).
  4. Removal/archival of unused `Backend/api/src/websocket/private-namespaces.gateway.ts`.
