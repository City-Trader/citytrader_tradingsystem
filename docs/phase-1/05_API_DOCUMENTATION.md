# 05 — Phase 1 API Documentation

All responses follow the existing City Trader envelope (`{ success, data, requestId }`).

## EA Bridge Gateway (`/api/v1/ea-bridge/*` — Dedicated EA Auth Only)

Never accepts user JWTs; never allows EA tokens on user endpoints.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/v1/ea-bridge/enroll/complete` | Single-use `enrollmentToken` + HTTPS | Completes enrollment, verifies `DEMO`, validates `XAUUSD` mapping, returns one-time `eaToken` + `signingSecret` |
| `POST` | `/api/v1/ea-bridge/heartbeat` | `EaAuthGuard` (Token + HMAC-SHA256 + TS + Nonce) | Re-verifies `DEMO`, updates quote/marketOpen/heartbeat; revokes token on non-DEMO |
| `POST` | `/api/v1/ea-bridge/sync` | `EaAuthGuard` | Syncs balance/equity/margin/leverage, positions, pending orders, XAUUSD spec |
| `GET` | `/api/v1/ea-bridge/commands/poll` | `EaAuthGuard` | Dispatches queued validated commands (`QUEUED` -> `SENT`) |
| `POST` | `/api/v1/ea-bridge/commands/:commandId/ack` | `EaAuthGuard` | Acknowledges receipt (`ACKNOWLEDGED`; never marks `FILLED`) |
| `POST` | `/api/v1/ea-bridge/commands/:commandId/result` | `EaAuthGuard` | Records broker retcode, tickets, price, final/UNKNOWN status |
| `POST` | `/api/v1/ea-bridge/disconnect` | `EaAuthGuard` | Marks connection offline |

## User EA Demo Trading Endpoints (`/api/v1/ea/*` — JWT + RBAC)

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/v1/ea/enrollments` | `ea:connect:own` + verified email | Create single-use short-lived enrollment token |
| `GET` | `/api/v1/ea/accounts/:id/connection` | `accounts:read:own` | EA health, DEMO verification, XAUUSD quote/spec |
| `GET` | `/api/v1/ea/accounts/:id/pending-orders` | `accounts:read:own` | Synced pending orders |
| `POST` | `/api/v1/ea/accounts/:id/revoke` | `ea:disconnect:own` | Revoke EA tokens & disconnect |
| `GET` / `PUT` | `/api/v1/ea/accounts/:id/risk-limits` | `accounts:read:own` / `trading:risk:manage:own` | Get/update per-account risk limits & per-account Emergency Stop |
| `GET` | `/api/v1/ea/accounts/:id/executions` | `accounts:read:own` | Execution requests + lifecycle events |
| `POST` | `/api/v1/ea/accounts/:id/orders/market` | `trading:execute:ea-demo` | Queue XAUUSD Demo Market BUY/SELL (`confirm: true` + UUID `idempotencyKey`) |
| `POST` | `/api/v1/ea/accounts/:id/orders/pending` | `trading:execute:ea-demo` | Queue XAUUSD Demo pending order |
| `POST` | `/api/v1/ea/accounts/:id/orders/pending/:ticket/cancel` | `trading:execute:ea-demo` | Queue pending cancel |
| `POST` | `/api/v1/ea/accounts/:id/orders/pending/:ticket/modify` | `trading:execute:ea-demo` | Queue pending modify |
| `POST` | `/api/v1/ea/accounts/:id/positions/:ticket/modify` | `trading:execute:ea-demo` | Queue position SL/TP modify |
| `POST` | `/api/v1/ea/accounts/:id/positions/:ticket/close` | `trading:execute:ea-demo` | Queue full close |
| `POST` | `/api/v1/ea/accounts/:id/positions/:ticket/partial-close` | `trading:execute:ea-demo` | Queue partial close |
| `POST` | `/api/v1/ea/accounts/:id/executions/:reqId/reconcile` | `accounts:read:own` | Reconcile `UNKNOWN`/`SENT` via synced MT5 state |

## Admin Authorization Endpoint

- `POST /api/v1/admin/ea/accounts/:id/authorize-demo` (`ADMIN` / `SUPER_ADMIN` + `trading:admin`) — explicitly grants/revokes per-account Demo execution authorization.
