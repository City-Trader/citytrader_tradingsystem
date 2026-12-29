# Notification Protocol (REST & WebSocket)

## Categories & Delivery States

- **Categories:** `ECONOMIC_NEWS`, `SIGNAL`, `ACCOUNT`, `MEMBERSHIP`, `SYSTEM`, `SECURITY`.
- **Channels:** `IN_APP`, `TELEGRAM` (plus Phase 3 `EMAIL` provider reused as needed).
- **Delivery statuses:** `PENDING`, `PROCESSING`, `SENT`, `FAILED`, `CANCELLED`, `UNKNOWN` (kept separate from `readAt`).
- **Uncertain external timeouts:** Recorded as `UNKNOWN` (`isUncertain: true`) in `notification_deliveries` so external messages are not blindly duplicated.

## REST Endpoints

- `GET /api/v1/notifications`
- `GET /api/v1/notifications/unread-count`
- `GET /api/v1/notifications/preferences`
- `PATCH /api/v1/notifications/preferences` (`marketingOptIn` defaults `false`)
- `PATCH /api/v1/notifications/read-all`
- `PATCH /api/v1/notifications/:id/read`

## `/notifications` WebSocket Namespace

- Strict JWT + live DB session + `tokenVersion` check (`WsAuthService`).
- Joins server-derived room `user:<userId>` (client-supplied user IDs are ignored).
- Server events: `namespace:status`, `notifications:created`, `notifications:updated`, `notifications:unread-count`, `news:upcoming`, `news:released`, `membership:updated`, `system:status`.
- Client events: `notifications:sync` (`{ sinceSequence, limit }`, bounded `<= 100`) and `notifications:heartbeat`.
- Immediate disconnect on session revocation via `auth:session-events`.
