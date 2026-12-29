import {
  AuditOutcome,
  ErrorCode,
  IBVerificationStatus,
  Permission,
  RoleName,
  UserStatus,
} from '@bui-help/shared-types';
import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuditService } from '../../audit/audit.service';
import { AppException } from '../../common/exceptions/app.exception';
import { RequestWithId } from '../../common/middleware/request-id.middleware';
import { PermissionsService } from '../../permissions/permissions.service';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../../users/identity-repository.interface';
import {
  AuthenticatedPrincipal,
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
  ROLES_KEY,
} from '../decorators/auth.decorators';
import { TokenService } from '../services/token.service';

export const AUTH_EVENTS_CHANNEL = 'auth:session-events';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokenService: TokenService,
    @Inject(IDENTITY_REPOSITORY) private readonly identityRepo: IdentityRepository,
    private readonly permissionsService: PermissionsService,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedPrincipal }>();
    const rawAuth = req.headers.authorization;
    if (!rawAuth || !rawAuth.startsWith('Bearer ')) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Authentication required.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const token = rawAuth.slice(7).trim();
    const claims = this.tokenService.verifyAccessToken(token);

    // Live check against DB/store: never trust stale JWT claims for session revocation or role changes.
    const [user, session] = await Promise.all([
      this.identityRepo.findUserById(claims.sub),
      this.identityRepo.findSessionById(claims.sid),
    ]);

    if (!user) {
      throw new AppException(ErrorCode.UNAUTHORIZED, 'Account not found.', HttpStatus.UNAUTHORIZED);
    }
    if (user.status !== UserStatus.ACTIVE) {
      throw new AppException(
        ErrorCode.ACCOUNT_DISABLED,
        'This account is disabled.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (user.tokenVersion !== claims.tv) {
      throw new AppException(
        ErrorCode.SESSION_REVOKED,
        'Session has been invalidated. Please sign in again.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (!session || session.userId !== user.id || session.revokedAt !== null || session.expiresAt <= new Date()) {
      throw new AppException(
        ErrorCode.SESSION_REVOKED,
        'Session has been revoked or expired. Please sign in again.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    req.user = {
      userId: user.id,
      sessionId: session.id,
      tokenVersion: user.tokenVersion,
      email: user.email,
      emailVerified: Boolean(user.emailVerifiedAt),
      roles: user.roles,
      permissions: this.permissionsService.getPermissionsForRoles(user.roles),
      ibStatus: user.ibStatus,
    };

    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<RoleName[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithId & { user?: AuthenticatedPrincipal }>();
    const user = req.user;
    if (!user || !requiredRoles.some((r) => user.roles.includes(r))) {
      await this.audit.log({
        actorUserId: user?.userId ?? null,
        actorRole: user?.roles.join(',') ?? null,
        action: 'ACCESS_DENIED',
        resourceType: 'ROUTE',
        resourceId: `${req.method} ${req.path}`,
        outcome: AuditOutcome.DENIED,
        correlationId: req.requestId ?? 'unknown',
        ipAddress: req.ip ?? null,
        metadata: { requiredRoles },
      });
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'You do not have the required role to access this resource.',
        HttpStatus.FORBIDDEN,
      );
    }
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissionsService: PermissionsService,
    private readonly audit: AuditService,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithId & { user?: AuthenticatedPrincipal }>();
    const user = req.user;
    if (!user || !this.permissionsService.hasAllPermissions(user.roles, requiredPermissions)) {
      await this.audit.log({
        actorUserId: user?.userId ?? null,
        actorRole: user?.roles.join(',') ?? null,
        action: 'ACCESS_DENIED',
        resourceType: 'ROUTE',
        resourceId: `${req.method} ${req.path}`,
        outcome: AuditOutcome.DENIED,
        correlationId: req.requestId ?? 'unknown',
        ipAddress: req.ip ?? null,
        metadata: { requiredPermissions },
      });
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'You do not have the required permissions for this operation.',
        HttpStatus.FORBIDDEN,
      );
    }
    return true;
  }
}

@Injectable()
export class EmailVerifiedGuard implements CanActivate {
  public canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: AuthenticatedPrincipal }>();
    if (!req.user) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Authentication required.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (!req.user.emailVerified) {
      throw new AppException(
        ErrorCode.EMAIL_VERIFICATION_REQUIRED,
        'Please verify your email address before performing this action.',
        HttpStatus.FORBIDDEN,
      );
    }
    return true;
  }
}

@Injectable()
export class IBVerifiedGuard implements CanActivate {
  public canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: AuthenticatedPrincipal }>();
    if (!req.user) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Authentication required.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const isAdmin =
      req.user.roles.includes(RoleName.ADMIN) || req.user.roles.includes(RoleName.SUPER_ADMIN);
    const isVerified =
      req.user.ibStatus === IBVerificationStatus.VERIFIED &&
      req.user.roles.includes(RoleName.IB_VERIFIED_MEMBER);
    if (!isAdmin && !isVerified) {
      throw new AppException(
        ErrorCode.IB_VERIFICATION_REQUIRED,
        'Verified IB membership is required to access this resource.',
        HttpStatus.FORBIDDEN,
      );
    }
    return true;
  }
}
