import {
  AuditOutcome,
  ErrorCode,
  RoleName,
  SafeUserDto,
  SessionSummaryDto,
  UserStatus,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AUTH_EVENTS_CHANNEL } from '../auth/guards/auth.guards';
import { AppException } from '../common/exceptions/app.exception';
import { EntitlementsService } from '../permissions/entitlements.service';
import { PermissionsService } from '../permissions/permissions.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import { UpdateProfileDto } from './dto/update-profile.dto';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
  UserEntity,
} from './identity-repository.interface';

@Injectable()
export class UsersService {
  constructor(
    @Inject(IDENTITY_REPOSITORY) private readonly repo: IdentityRepository,
    private readonly permissionsService: PermissionsService,
    private readonly entitlementsService: EntitlementsService,
    private readonly audit: AuditService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public toSafeUser(user: UserEntity): SafeUserDto {
    const emailVerified = Boolean(user.emailVerifiedAt);
    const entitlements = this.entitlementsService.compute({
      emailVerified,
      ibStatus: user.ibStatus,
      roles: user.roles,
    });
    return {
      id: user.id,
      email: user.email,
      fullName: user.displayName,
      status: user.status,
      emailVerified,
      emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
      timezone: user.timezone,
      preferredLocale: user.preferredLocale,
      roles: [...user.roles],
      permissions: this.permissionsService.getPermissionsForRoles(user.roles),
      ibStatus: user.ibStatus,
      entitlements: entitlements.entitlements,
      lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }

  public async getProfileOrThrow(userId: string): Promise<SafeUserDto> {
    const user = await this.repo.findUserById(userId);
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }
    return this.toSafeUser(user);
  }

  public async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
    ctx: { requestId: string; ipAddress?: string; userAgent?: string; roles: RoleName[] },
  ): Promise<SafeUserDto> {
    if (dto.timezone !== undefined) {
      try {
        Intl.DateTimeFormat('en-US', { timeZone: dto.timezone });
      } catch {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          `Invalid IANA timezone '${dto.timezone}'.`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const updated = await this.repo.updateUserProfile(userId, {
      displayName: dto.fullName?.trim(),
      timezone: dto.timezone,
      preferredLocale: dto.preferredLocale?.trim(),
    });

    await this.audit.log({
      actorUserId: userId,
      actorRole: ctx.roles.join(','),
      targetUserId: userId,
      action: 'PROFILE_UPDATED',
      resourceType: 'USER',
      resourceId: userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: ctx.requestId,
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
      metadata: { fields: Object.keys(dto) },
    });

    return this.toSafeUser(updated);
  }

  public async listMySessions(
    userId: string,
    currentSessionId: string,
  ): Promise<SessionSummaryDto[]> {
    const sessions = await this.repo.listActiveSessionsForUser(userId, new Date());
    return sessions.map((s) => ({
      id: s.id,
      familyId: s.familyId,
      userAgent: s.userAgent,
      ipAddress: s.ipAddress,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt ? s.lastUsedAt.toISOString() : null,
      expiresAt: s.expiresAt.toISOString(),
      isCurrent: s.id === currentSessionId,
    }));
  }

  public async revokeMySession(
    userId: string,
    sessionId: string,
    ctx: { requestId: string; ipAddress?: string; userAgent?: string; roles: RoleName[] },
  ): Promise<{ revoked: boolean }> {
    const revoked = await this.repo.revokeSessionByIdForUser(
      sessionId,
      userId,
      'USER_REVOKED_SESSION',
      new Date(),
    );
    if (!revoked) {
      throw new AppException(
        ErrorCode.NOT_FOUND,
        'Active session not found.',
        HttpStatus.NOT_FOUND,
      );
    }

    await this.bus.publish(
      AUTH_EVENTS_CHANNEL,
      JSON.stringify({ userId, sessionId, reason: 'USER_REVOKED_SESSION' }),
    );
    await this.audit.log({
      actorUserId: userId,
      actorRole: ctx.roles.join(','),
      targetUserId: userId,
      action: 'SESSION_REVOKED',
      resourceType: 'REFRESH_SESSION',
      resourceId: sessionId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: ctx.requestId,
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
    });
    return { revoked: true };
  }

  public async listUsersForAdmin(params: {
    page: number;
    limit: number;
    search?: string;
    role?: RoleName;
    status?: UserStatus;
  }): Promise<{ items: SafeUserDto[]; total: number }> {
    const res = await this.repo.listUsers(params);
    return {
      total: res.total,
      items: res.items.map((u) => this.toSafeUser(u)),
    };
  }

  public async updateUserRolesForAdmin(
    targetUserId: string,
    roles: RoleName[],
    reason: string,
    actor: {
      userId: string;
      roles: RoleName[];
      requestId: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    },
    membershipStatus?: string | null,
  ): Promise<SafeUserDto> {
    if (actor.userId === targetUserId) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Administrators cannot modify their own roles.',
        HttpStatus.FORBIDDEN,
      );
    }

    const nextRoles = Array.from(new Set(roles));
    if (nextRoles.length === 0) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'At least one role must remain assigned to a user.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const existing = await this.repo.findUserById(targetUserId);
    if (!existing) {
      throw new AppException(ErrorCode.NOT_FOUND, 'User not found.', HttpStatus.NOT_FOUND);
    }

    // Refuse assigning deprecated legacy IB_VERIFIED_MEMBER role as a new grant.
    if (
      nextRoles.includes(RoleName.IB_VERIFIED_MEMBER) &&
      !existing.roles.includes(RoleName.IB_VERIFIED_MEMBER)
    ) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'IB_VERIFIED_MEMBER is deprecated and cannot be newly assigned.',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Keep VIP_MEMBER synchronized with Membership lifecycle (works in both memory and Prisma modes).
    const hadVip = existing.roles.includes(RoleName.VIP_MEMBER);
    const wantsVip = nextRoles.includes(RoleName.VIP_MEMBER);
    if (hadVip !== wantsVip) {
      if (wantsVip && membershipStatus !== 'ACTIVE') {
        throw new AppException(
          ErrorCode.INVALID_MEMBERSHIP_TRANSITION,
          'Grant VIP_MEMBER through /admin/memberships/:id/approve to keep membership records consistent.',
          HttpStatus.CONFLICT,
        );
      }
      if (!wantsVip && membershipStatus === 'ACTIVE') {
        throw new AppException(
          ErrorCode.INVALID_MEMBERSHIP_TRANSITION,
          'Revoke VIP_MEMBER through /admin/memberships/:id/revoke to keep membership and Telegram sync consistent.',
          HttpStatus.CONFLICT,
        );
      }
    }

    const changed =
      existing.roles.length !== nextRoles.length ||
      existing.roles.some((r) => !nextRoles.includes(r));

    const result = await this.repo.updateUserRolesAtomic({
      userId: targetUserId,
      roles: nextRoles,
      grantedById: actor.userId,
      now: new Date(),
      revokeSessions: changed,
      revokeReason: 'ADMIN_ROLE_CHANGED',
    });

    if (changed) {
      await this.bus.publish(
        AUTH_EVENTS_CHANNEL,
        JSON.stringify({ userId: targetUserId, reason: 'ADMIN_ROLE_CHANGED' }),
      );
    }

    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      targetUserId,
      action: 'ADMIN_USER_ROLES_UPDATED',
      resourceType: 'USER',
      resourceId: targetUserId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: actor.requestId,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        beforeRoles: result.beforeRoles,
        afterRoles: result.user.roles,
        revokedSessions: result.revokedSessions,
        reason: reason.trim(),
      },
    });

    return this.toSafeUser(result.user);
  }

  public async suspendUserForAdmin(
    targetUserId: string,
    reason: string,
    actor: {
      userId: string;
      roles: RoleName[];
      requestId: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    },
  ): Promise<SafeUserDto> {
    if (actor.userId === targetUserId) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Administrators cannot suspend their own account.',
        HttpStatus.FORBIDDEN,
      );
    }

    const result = await this.repo.suspendUserAtomic({
      userId: targetUserId,
      reason: 'ACCOUNT_SUSPENDED',
      now: new Date(),
    });

    await this.bus.publish(
      AUTH_EVENTS_CHANNEL,
      JSON.stringify({ userId: targetUserId, reason: 'ACCOUNT_SUSPENDED' }),
    );

    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      targetUserId,
      action: 'ADMIN_USER_SUSPENDED',
      resourceType: 'USER',
      resourceId: targetUserId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: actor.requestId,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        beforeStatus: result.beforeStatus,
        afterStatus: result.user.status,
        revokedSessions: result.revokedSessions,
        reason: reason.trim(),
      },
    });

    return this.toSafeUser(result.user);
  }

  public async reactivateUserForAdmin(
    targetUserId: string,
    reason: string,
    actor: {
      userId: string;
      roles: RoleName[];
      requestId: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    },
  ): Promise<SafeUserDto> {
    const result = await this.repo.reactivateUserAtomic({
      userId: targetUserId,
      now: new Date(),
    });

    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      targetUserId,
      action: 'ADMIN_USER_REACTIVATED',
      resourceType: 'USER',
      resourceId: targetUserId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: actor.requestId,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        beforeStatus: result.beforeStatus,
        afterStatus: result.user.status,
        reason: reason.trim(),
      },
    });

    return this.toSafeUser(result.user);
  }
}
