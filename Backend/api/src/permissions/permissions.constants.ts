import { Permission, RoleName } from '@bui-help/shared-types';

export const ROLE_PERMISSIONS: Readonly<Record<RoleName, readonly Permission[]>> = {
  [RoleName.USER]: [
    'market:basic:read',
    'ib:submit',
    'ib:read:own',
    'key-levels:read',
    'risk:estimate',
    'accounts:read:own',
    'accounts:manage:own',
    'trading:preview:own',
    'trading:execute:demo',
  ],
  [RoleName.IB_VERIFIED_MEMBER]: [
    'market:basic:read',
    'market:member:read',
    'ib:submit',
    'ib:read:own',
    'key-levels:read',
    'signals:read',
    'signals:history:read',
    'risk:estimate',
    'accounts:read:own',
    'accounts:manage:own',
    'trading:preview:own',
    'trading:execute:demo',
  ],
  [RoleName.ADMIN]: [
    'market:basic:read',
    'market:member:read',
    'ib:read:own',
    'ib:review',
    'key-levels:read',
    'signals:read',
    'signals:history:read',
    'risk:estimate',
    'accounts:read:own',
    'accounts:manage:own',
    'trading:preview:own',
    'trading:execute:demo',
    'trading:admin',
    'strategies:read',
    'strategies:manage',
    'strategies:activate',
    'users:read',
    'audit:read',
  ],
  [RoleName.SUPER_ADMIN]: [
    'market:basic:read',
    'market:member:read',
    'ib:read:own',
    'ib:review',
    'key-levels:read',
    'signals:read',
    'signals:history:read',
    'risk:estimate',
    'accounts:read:own',
    'accounts:manage:own',
    'trading:preview:own',
    'trading:execute:demo',
    'trading:admin',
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
