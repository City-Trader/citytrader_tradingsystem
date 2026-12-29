import { Permission, RoleName, IBVerificationStatus } from '@bui-help/shared-types';
import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ROLES_KEY = 'requiredRoles';
export const Roles = (...roles: RoleName[]) => SetMetadata(ROLES_KEY, roles);

export const PERMISSIONS_KEY = 'requiredPermissions';
export const Permissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export interface AuthenticatedPrincipal {
  userId: string;
  sessionId: string;
  tokenVersion: number;
  email: string;
  emailVerified: boolean;
  roles: RoleName[];
  permissions: Permission[];
  ibStatus: IBVerificationStatus | 'NONE';
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal | undefined => {
    const req = ctx.switchToHttp().getRequest<{ user?: AuthenticatedPrincipal }>();
    return req.user;
  },
);
