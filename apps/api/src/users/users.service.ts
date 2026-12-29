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
}
