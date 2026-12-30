# City Trader — Admin User Management API Integration Guide

## 1. Overview & Authorization Model

Phase 7B exposes dedicated, audited endpoints for managing user roles and account status while preserving strict privilege boundaries:

- **Target roles:** `USER`, `VIP_MEMBER`, `ADMIN`, `SUPER_ADMIN` (`IB_VERIFIED_MEMBER` is deprecated and preserved strictly for historical records).
- **`SUPER_ADMIN` ONLY:** Assigning/removing roles, suspending users, and reactivating users require **both** `RoleName.SUPER_ADMIN` and the corresponding permission (`roles:manage` or `users:manage`).
- **`ADMIN` is explicitly denied:** Operations admins keep read-only `users:read`, `audit:read`, membership review (`membership:admin`), calendar management, and job monitoring — they receive `403 FORBIDDEN` on role/suspension endpoints.

## 2. Endpoints (`OpenAPI v0.5.3`)

Base path: `/api/v1/admin`

| Method | Path | Required Role & Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/admin/users` | `ADMIN` or `SUPER_ADMIN` (`users:read`) | Paginated user listing (safe fields only; never hashes/tokens) |
| `PATCH` | `/admin/users/:id/roles` | **`SUPER_ADMIN` only** (`roles:manage`) | Replace a user's roles atomically |
| `POST` | `/admin/users/:id/suspend` | **`SUPER_ADMIN` only** (`users:manage`) | Suspend a user account and revoke all active sessions |
| `POST` | `/admin/users/:id/reactivate` | **`SUPER_ADMIN` only** (`users:manage`) | Reactivate a suspended account (never restores old sessions) |

## 3. Request & Response Contracts

### Replace User Roles

`PATCH /api/v1/admin/users/:id/roles`

```json
{
  "roles": ["USER", "ADMIN"],
  "reason": "Promoted to operations admin after security review."
}
```

Validation rules:

- `roles`: non-empty unique array of valid `RoleName` enum values.
- `reason`: required string, 5 to 500 characters (stored in immutable `AuditLog`).

### Suspend / Reactivate User

`POST /api/v1/admin/users/:id/suspend`
`POST /api/v1/admin/users/:id/reactivate`

```json
{
  "reason": "Suspicious session activity reported by user."
}
```

### Response Envelope

Returns standard `{ success: true, data: SafeUserDto, requestId }`. Passwords, password hashes, tokens, and challenge hashes are never returned.

## 4. Security & Concurrency Invariants

1. **No self-modification:** Attempting to modify your own roles or suspend your own account returns `403 FORBIDDEN`.
2. **Final active `SUPER_ADMIN` protection:** Both repositories enforce that at least one `ACTIVE` `SUPER_ADMIN` must remain. In PostgreSQL (`PrismaIdentityRepository`), concurrent requests serialize inside `$transaction` using `SELECT pg_advisory_xact_lock(7001001)`. Removing or suspending the final active `SUPER_ADMIN` returns `409 CONFLICT`.
3. **Deprecated legacy role guard:** Assigning `IB_VERIFIED_MEMBER` to a user who does not already hold it returns `400 VALIDATION_ERROR`.
4. **VIP membership consistency:**
   - Granting `VIP_MEMBER` directly when `Membership.status !== "ACTIVE"` returns `409 INVALID_MEMBERSHIP_TRANSITION`. Use `POST /api/v1/admin/memberships/:id/approve`.
   - Removing `VIP_MEMBER` directly when `Membership.status === "ACTIVE"` returns `409 INVALID_MEMBERSHIP_TRANSITION`. Use `POST /api/v1/admin/memberships/:id/revoke` so Telegram VIP sync runs cleanly.
5. **Immediate revocation:** Role changes and suspensions increment `tokenVersion`, revoke all active `RefreshSession` rows, and publish `AUTH_EVENTS_CHANNEL` so open Socket.IO connections (`/market`, `/account`, `/signals`, `/notifications`) disconnect across instances.
6. **Reactivation does not restore sessions:** After `POST /admin/users/:id/reactivate`, old refresh cookies and access tokens remain invalid; the user must sign in again.
7. **Suspended login behavior:** Suspended users attempting `POST /api/v1/auth/login` receive `403 ACCOUNT_DISABLED`.
8. **Immutable audit trail:** Every action records `ADMIN_USER_ROLES_UPDATED`, `ADMIN_USER_SUSPENDED`, or `ADMIN_USER_REACTIVATED` with actor, target user, before/after state, revoked session count, and reason.

## 5. Frontend Integration Checklist

- Gate role/suspend/reactivate UI strictly to `user.roles.includes("SUPER_ADMIN")`.
- Always collect a mandatory `reason` field (min 5 chars) in a confirmation modal.
- Handle `409 CONFLICT` and `409 INVALID_MEMBERSHIP_TRANSITION` explicitly by surfacing the backend `error.message` and directing admins to `/admin/memberships` for VIP changes.
- After modifying roles or suspending a user, refresh the `/admin/users` table from the server response.
