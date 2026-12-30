import { Permission, RoleName } from '@bui-help/shared-types';

/**
 * Centralized City Trader RBAC Permission Matrix.
 * - USER (verified email): market data, charts, key levels, indicators, risk calculator,
 *   economic calendar, news alerts, trading journal, trading analytics, and account sync.
 *   NO IB verification is required!
 * - VIP_MEMBER: independent of broker/IB affiliation; additionally grants premium custom
 *   signals (`signals:read`, `signals:history:read`) and VIP Telegram eligibility.
 * - IB_VERIFIED_MEMBER (DEPRECATED): preserved solely for historical DB rows; receives ONLY
 *   standard USER permissions and is NOT auto-promoted to VIP_MEMBER.
 * - Live/real trade execution is NEVER granted by any role.
 */
const STANDARD_USER_PERMISSIONS: readonly Permission[] = [
  'market:basic:read',
  'market:member:read',
  'ib:submit',
  'ib:read:own',
  'key-levels:read',
  'risk:estimate',
  'accounts:read:own',
  'accounts:manage:own',
  'ea:connect:own',
  'ea:disconnect:own',
  'trading:preview:own',
  /** MOCK-only simulated dev actions (never enables real or EA execution). */
  'trading:execute:demo',
  'trading:risk:manage:own',
  'calendar:read',
  'notifications:read',
  'notifications:manage-own',
  'telegram:link',
  'membership:read-own',
  'journal:read-own',
  'journal:write-own',
  'analytics:read-own',
];

export const ROLE_PERMISSIONS: Readonly<Record<RoleName, readonly Permission[]>> = {
  [RoleName.USER]: STANDARD_USER_PERMISSIONS,
  [RoleName.IB_VERIFIED_MEMBER]: STANDARD_USER_PERMISSIONS,
  [RoleName.VIP_MEMBER]: [
    ...STANDARD_USER_PERMISSIONS,
    'signals:read',
    'signals:history:read',
  ],
  [RoleName.ADMIN]: [
    ...STANDARD_USER_PERMISSIONS,
    'ib:review',
    'signals:read',
    'signals:history:read',
    'trading:execute:ea-demo',
    'trading:admin',
    'calendar:admin',
    'membership:admin',
    'jobs:admin',
    'strategies:read',
    'strategies:manage',
    'strategies:activate',
    'users:read',
    'audit:read',
  ],
  [RoleName.SUPER_ADMIN]: [
    ...STANDARD_USER_PERMISSIONS,
    'ib:review',
    'signals:read',
    'signals:history:read',
    'trading:execute:ea-demo',
    'trading:admin',
    'calendar:admin',
    'membership:admin',
    'jobs:admin',
    'strategies:read',
    'strategies:manage',
    'strategies:activate',
    'users:read',
    'users:manage',
    'audit:read',
    'roles:manage',
  ],
};

export function resolvePermissionsForRoles(roles: readonly RoleName[]): Permission[] {
  const set = new Set<Permission>();
  for (const role of roles) {
    const perms = ROLE_PERMISSIONS[role];
    if (perms) {
      for (const perm of perms) {
        set.add(perm);
      }
    }
  }
  return Array.from(set);
}
