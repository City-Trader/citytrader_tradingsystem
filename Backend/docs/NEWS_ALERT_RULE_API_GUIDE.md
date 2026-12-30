# City Trader — NewsAlertRule API Integration Guide

## 1. Overview

Phase 7C exposes full user-owned CRUD APIs over the existing Prisma `NewsAlertRule` model (`database/prisma/schema.prisma`). No schema migration is required.

- Authenticated users manage their own custom economic news alert rules independently of global notification preferences (`GET/PATCH /api/v1/notifications/preferences`).
- Default `NotificationPreference` evaluation remains preserved alongside enabled custom `NewsAlertRule` evaluation inside `NewsAlertsService.handleCalendarChange()`.
- Alerts are strictly **informational risk warnings** — never trading signals or execution authorizations.

## 2. Endpoints (`OpenAPI v0.5.3`)

Base path: `/api/v1/news-alerts/rules`

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/news-alerts/rules` | `notifications:read` | List authenticated user's rules |
| `POST` | `/news-alerts/rules` | `notifications:manage-own` | Create a new custom rule |
| `GET` | `/news-alerts/rules/:id` | `notifications:read` | Get a single owned rule (`404` on cross-tenant) |
| `PATCH` | `/news-alerts/rules/:id` | `notifications:manage-own` | Update an owned rule & reschedule pending jobs |
| `DELETE` | `/news-alerts/rules/:id` | `notifications:manage-own` | Delete an owned rule & cancel pending jobs |

All endpoints require a valid Bearer JWT (`JwtAuthGuard` + `PermissionsGuard`).

## 3. Payload Contract & Validation

### Create Rule (`POST /api/v1/news-alerts/rules`)

```json
{
  "name": "High-Impact USD Inflation Watch",
  "currencies": ["USD"],
  "categories": ["INFLATION", "CENTRAL_BANK"],
  "minimumImpact": "HIGH",
  "reminderOffsetsMinutes": [60, 15, 0],
  "channels": ["IN_APP", "TELEGRAM"],
  "isEnabled": true
}
```

### Field Constraints

- `name`: string, 2–120 chars (required on create).
- `currencies`: up to 10 unique 3-letter ISO codes (normalized uppercase; default `["USD"]`).
- `categories`: up to 10 unique category strings, max 64 chars each (normalized uppercase; empty array matches all categories).
- `minimumImpact`: `LOW` | `MEDIUM` | `HIGH` | `UNKNOWN` (default `HIGH`).
- `reminderOffsetsMinutes`: 1–7 unique integers drawn strictly from `[0, 5, 15, 30, 60, 120, 1440]` (default `[60, 30, 15, 5, 0]`).
- `channels`: 1–2 unique strings drawn strictly from `["IN_APP", "TELEGRAM"]` (default `["IN_APP"]`).
- `isEnabled`: boolean (default `true`).
- Per-user cap: `NEWS_ALERT_MAX_RULES_PER_USER` (default `20`, range `1–100`). Exceeding the cap returns `400 VALIDATION_ERROR`.

### Update Rule (`PATCH /api/v1/news-alerts/rules/:id`)

All fields are optional. Updating a rule cancels obsolete delayed/waiting queue jobs containing `:r:<ruleId>:` and reschedules against upcoming events if `isEnabled` is `true`.

## 4. Deduplication, Quiet Hours & Channel Safety

- **Deterministic dedupe key:** `news:<eventId>:v<eventVersion>:u:<userId>:r:<ruleId>:o:<offset|REVISION>:<channel>` prevents duplicate alerts across retries, event resyncs, and multiple instances.
- **Quiet hours:** Trigger times falling inside the user's configured `NotificationPreference` quiet hours (in the user's IANA timezone) are skipped cleanly.
- **Telegram fail-closed behavior:**
  - When `TELEGRAM_ENABLED=false` (default in local/CI), `TELEGRAM` delivery jobs are skipped safely without throwing errors or blocking `IN_APP` delivery.
  - When `TELEGRAM_ENABLED=true`, users without an active linked `TelegramAccount` are skipped gracefully without infinite BullMQ retries.
- **Release-time accuracy:** Alerts fired at `offset === 0` never fabricate actual values; confirmed actual figures appear only after the provider confirms `actual !== null`.
- **Audit logging:** Create, update, and delete record `NEWS_ALERT_RULE_CREATED`, `NEWS_ALERT_RULE_UPDATED`, and `NEWS_ALERT_RULE_DELETED`.

## 5. Error Handling

- `400 VALIDATION_ERROR`: invalid channel, offset, currency format, or max rules cap reached.
- `401 UNAUTHORIZED`: missing/expired/revoked access token.
- `404 NOT_FOUND`: rule does not exist or belongs to another user (prevents IDOR enumeration).
