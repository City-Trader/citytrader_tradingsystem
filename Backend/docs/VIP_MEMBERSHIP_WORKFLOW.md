# VIP Membership Workflow (Broker & IB Independent)

## Product Requirement Update

**IB Verification is no longer required** for **City Trader**. Users do **not** need to join any broker's IB network or pass Lirunex Partner API checks.

## Target Roles

- `USER` (verified email) — real-time market data & charts, key levels, indicators, risk calculator, economic calendar, news alerts, trading journal, trading analytics, and authorized account synchronization.
- `VIP_MEMBER` (independent of broker/IB affiliation) — additionally grants premium custom signals (`signals:read`, `signals:history:read`), VIP Telegram channel/group eligibility, and owner-approved premium features.
- `IB_VERIFIED_MEMBER` (**deprecated legacy role**) — preserved in the database for historical compatibility only; receives standard `USER` permissions and is **not** automatically converted to `VIP_MEMBER`.
- `ADMIN` / `SUPER_ADMIN` — operational and platform administration.

No role ever grants real/live broker trade execution (`tradeExecution: false`).

## Lifecycle States

- `PENDING` → awaiting email verification and/or admin approval.
- `ACTIVE` → approved by admin (email verified required; default `source: "ADMIN_GRANT"`); grants `VIP_MEMBER` role, emits `VIP_MEMBERSHIP_APPROVED`, and queues Telegram VIP permission check/sync.
- `EXPIRED` / `SUSPENDED` / `REVOKED` → removes `VIP_MEMBER` role immediately, broadcasts `VIP_MEMBERSHIP_REVOKED` on `AUTH_EVENTS_CHANNEL` (disconnecting active `/signals` WS connections), and queues Telegram removal reconciliation.

## Telegram Sync States

`NOT_LINKED`, `PENDING`, `SYNCHRONIZED`, `FAILED`, `REVOKED`, `UNKNOWN`.

Removal is never reported as `REVOKED` until the Telegram provider confirms success.

## Legacy IB Verification Endpoints

`/api/v1/ib/*` endpoints remain mounted solely as `@deprecated` legacy endpoints so historical records and audit logs are preserved without destructive migrations.

## REST Endpoints

- `GET /api/v1/membership/me`
- `GET /api/v1/membership/status`
- `GET /api/v1/admin/memberships` (`membership:admin`)
- `POST /api/v1/admin/memberships/:id/approve` (`membership:admin`)
- `POST /api/v1/admin/memberships/:id/revoke` (`membership:admin`)
- `POST /api/v1/admin/memberships/:id/resync` (`membership:admin`)
