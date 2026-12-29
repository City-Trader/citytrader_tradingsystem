import { Permission, RoleName } from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { resolvePermissionsForRoles } from './permissions.constants';

@Injectable()
export class PermissionsService {
  public getPermissionsForRoles(roles: readonly RoleName[]): Permission[] {
    return resolvePermissionsForRoles(roles);
  }

  public hasAllPermissions(
    roles: readonly RoleName[],
    required: readonly Permission[],
  ): boolean {
    if (required.length === 0) {
      return true;
    }
    const granted = new Set(resolvePermissionsForRoles(roles));
    return required.every((p) => granted.has(p));
  }
}
