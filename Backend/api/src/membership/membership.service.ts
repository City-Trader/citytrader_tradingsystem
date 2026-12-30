import {
  AuditOutcome,
  ErrorCode,
  MembershipDto,
  MembershipStatus,
  RoleName,
  TelegramSyncStatus,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { AUTH_EVENTS_CHANNEL } from '../auth/guards/auth.guards';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { QueuesService } from '../jobs/queues.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import { TELEGRAM_PROVIDER, TelegramProvider } from '../telegram/telegram-providers';
import { TELEGRAM_REPOSITORY, TelegramRepository } from '../telegram/telegram-repository.interface';
import { IDENTITY_REPOSITORY, IdentityRepository } from '../users/identity-repository.interface';
import {
  MEMBERSHIP_REPOSITORY,
  MembershipRepository,
} from './membership-repository.interface';

@Injectable()
export class MembershipService implements OnModuleInit {
  constructor(
    private readonly config: AppConfigService,
    @Inject(MEMBERSHIP_REPOSITORY) private readonly repo: MembershipRepository,
    @Inject(IDENTITY_REPOSITORY) private readonly identityRepo: IdentityRepository,
    @Inject(TELEGRAM_REPOSITORY) private readonly tgRepo: TelegramRepository,
    @Inject(TELEGRAM_PROVIDER) private readonly tgProvider: TelegramProvider,
    private readonly notifications: NotificationsService,
    private readonly queues: QueuesService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    private readonly audit: AuditService,
  ) {}

  public async onModuleInit(): Promise<void> {
    this.queues.registerProcessor('vip-membership-reconcile', async (payload) => {
      const membershipId = String(payload.membershipId ?? '');
      if (membershipId) {
        await this.reconcileTelegramForMembership(membershipId);
      } else {
        await this.sweepExpiredMemberships();
      }
    });
  }

  public async getMyMembership(userId: string): Promise<MembershipDto> {
    const rec = await this.repo.getOrCreateForUser(userId);
    if (
      rec.status === MembershipStatus.ACTIVE &&
      rec.expiresAt &&
      new Date(rec.expiresAt).getTime() <= Date.now()
    ) {
      return this.expireMembership(rec.id, 'VIP membership expired.', `expiry:${rec.id}`);
    }
    return rec;
  }

  public async expireMembership(
    id: string,
    reason: string,
    correlationId: string,
  ): Promise<MembershipDto> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppException(ErrorCode.MEMBERSHIP_NOT_FOUND, 'Membership not found.', HttpStatus.NOT_FOUND);
    }
    const updated = await this.repo.transitionStatus({
      id,
      toStatus: MembershipStatus.EXPIRED,
      actorUserId: null,
      reason,
      telegramSyncStatus: TelegramSyncStatus.PENDING,
    });
    await this.identityRepo.removeRole(existing.userId, RoleName.VIP_MEMBER);
    await this.bus.publish(
      AUTH_EVENTS_CHANNEL,
      JSON.stringify({ userId: existing.userId, reason: 'VIP_MEMBERSHIP_REVOKED' }),
    );
    await this.queues.enqueue(
      'vip-membership-reconcile',
      'expire-vip-access',
      { membershipId: updated.id },
      { jobId: `vip:expire:${updated.id}:${Date.now()}`, processImmediatelyInMemory: true },
    );
    await this.notifications.notifyMembershipUpdated(
      existing.userId,
      'City Trader VIP Membership Expired',
      'Your VIP membership has expired and premium access has been removed.',
      { membershipId: updated.id, status: updated.status },
      `membership:${updated.id}:EXPIRED:${Date.now()}`,
    );
    await this.audit.log({
      actorUserId: null,
      actorRole: 'SYSTEM',
      action: 'MEMBERSHIP_EXPIRED',
      resourceType: 'MEMBERSHIP',
      resourceId: updated.id,
      targetUserId: existing.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { reason },
    });
    return (await this.repo.findById(updated.id)) ?? updated;
  }

  public async sweepExpiredMemberships(now = new Date()): Promise<number> {
    const expired = await this.repo.findExpiredActive(now);
    for (const m of expired) {
      await this.expireMembership(m.id, 'Scheduled expiration sweep.', `expiry-sweep:${m.id}`);
    }
    return expired.length;
  }

  public async listAll(page: number, limit: number, status?: MembershipStatus) {
    return this.repo.listAll(page, limit, status);
  }

  public async approve(
    id: string,
    actor: AuthenticatedPrincipal,
    reason: string,
    expiresAtIso: string | undefined,
    correlationId: string,
  ): Promise<MembershipDto> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppException(ErrorCode.MEMBERSHIP_NOT_FOUND, 'Membership not found.', HttpStatus.NOT_FOUND);
    }
    const user = await this.identityRepo.findUserById(existing.userId);
    if (!user || !user.emailVerifiedAt) {
      throw new AppException(
        ErrorCode.EMAIL_VERIFICATION_REQUIRED,
        'User must verify their email before VIP membership can be approved.',
        HttpStatus.CONFLICT,
      );
    }

    const updated = await this.repo.transitionStatus({
      id,
      toStatus: MembershipStatus.ACTIVE,
      actorUserId: actor.userId,
      reason,
      expiresAt: expiresAtIso ? new Date(expiresAtIso) : null,
      telegramSyncStatus: TelegramSyncStatus.PENDING,
    });

    await this.identityRepo.assignRole(existing.userId, RoleName.VIP_MEMBER);
    await this.bus.publish(
      AUTH_EVENTS_CHANNEL,
      JSON.stringify({ userId: existing.userId, reason: 'VIP_MEMBERSHIP_APPROVED' }),
    );
    await this.queues.enqueue(
      'vip-membership-reconcile',
      'sync-vip-access',
      { membershipId: updated.id },
      { jobId: `vip:approve:${updated.id}:${Date.now()}`, processImmediatelyInMemory: true },
    );
    await this.notifications.notifyMembershipUpdated(
      existing.userId,
      'City Trader VIP Membership Active',
      'Your VIP membership has been approved. Note: IB/VIP membership never authorizes broker trading.',
      { membershipId: updated.id, status: updated.status },
      `membership:${updated.id}:APPROVED:${Date.now()}`,
    );
    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      action: 'MEMBERSHIP_APPROVED',
      resourceType: 'MEMBERSHIP',
      resourceId: updated.id,
      targetUserId: existing.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { reason, expiresAt: expiresAtIso ?? null },
    });
    return (await this.repo.findById(updated.id)) ?? updated;
  }

  public async revoke(
    id: string,
    actor: AuthenticatedPrincipal,
    reason: string,
    correlationId: string,
  ): Promise<MembershipDto> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppException(ErrorCode.MEMBERSHIP_NOT_FOUND, 'Membership not found.', HttpStatus.NOT_FOUND);
    }

    // 1. Persist revocation + remove app entitlement immediately
    const updated = await this.repo.transitionStatus({
      id,
      toStatus: MembershipStatus.REVOKED,
      actorUserId: actor.userId,
      reason,
      telegramSyncStatus: TelegramSyncStatus.PENDING,
    });
    await this.identityRepo.removeRole(existing.userId, RoleName.VIP_MEMBER);

    // 2. Publish authorization event so active /signals and /notifications sockets react immediately
    await this.bus.publish(
      AUTH_EVENTS_CHANNEL,
      JSON.stringify({ userId: existing.userId, reason: 'VIP_MEMBERSHIP_REVOKED' }),
    );

    // 3. Queue Telegram removal reconciliation (never claims removed until confirmed!)
    await this.queues.enqueue(
      'vip-membership-reconcile',
      'revoke-vip-access',
      { membershipId: updated.id },
      { jobId: `vip:revoke:${updated.id}:${Date.now()}`, processImmediatelyInMemory: true },
    );

    await this.notifications.notifyMembershipUpdated(
      existing.userId,
      'City Trader VIP Membership Revoked',
      `Your VIP membership has been revoked. Reason: ${reason}`,
      { membershipId: updated.id, status: updated.status },
      `membership:${updated.id}:REVOKED:${Date.now()}`,
    );

    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      action: 'MEMBERSHIP_REVOKED',
      resourceType: 'MEMBERSHIP',
      resourceId: updated.id,
      targetUserId: existing.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { reason },
    });
    return (await this.repo.findById(updated.id)) ?? updated;
  }

  public async requestResync(
    id: string,
    actor: AuthenticatedPrincipal,
    correlationId: string,
  ): Promise<MembershipDto> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppException(ErrorCode.MEMBERSHIP_NOT_FOUND, 'Membership not found.', HttpStatus.NOT_FOUND);
    }
    await this.reconcileTelegramForMembership(id);
    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      action: 'MEMBERSHIP_RESYNC_REQUESTED',
      resourceType: 'MEMBERSHIP',
      resourceId: id,
      targetUserId: existing.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
    });
    return (await this.repo.findById(id)) ?? existing;
  }

  public async reconcileTelegramForMembership(membershipId: string): Promise<void> {
    const membership = await this.repo.findById(membershipId);
    if (!membership) return;
    const tg = await this.tgRepo.getByUserId(membership.userId);
    if (!tg || !tg.isActive || !tg.telegramUserId) {
      await this.repo.recordSyncAttempt({
        membershipId,
        action: membership.status === MembershipStatus.REVOKED ? 'REVOKE' : 'SYNC',
        syncStatus: TelegramSyncStatus.NOT_LINKED,
        errorMessage: 'Telegram account is not linked.',
      });
      return;
    }

    const vipChatId = this.config.telegramVipChatId || 'MOCK_VIP_CHAT';
    if (membership.status === MembershipStatus.REVOKED || membership.status === MembershipStatus.EXPIRED) {
      if (!this.tgProvider.isConfigured) {
        await this.repo.recordSyncAttempt({
          membershipId,
          action: 'REVOKE',
          syncStatus: TelegramSyncStatus.UNKNOWN,
          errorMessage: 'Telegram provider not configured; VIP removal pending manual verification.',
        });
        return;
      }
      const res = await this.tgProvider.revokeVipMember(vipChatId, tg.telegramUserId);
      const nextSync = res.ok ? TelegramSyncStatus.REVOKED : TelegramSyncStatus.FAILED;
      await this.tgRepo.updateSyncState(membership.userId, {
        syncStatus: nextSync,
        vipGroupAuthorized: res.ok ? false : tg.vipGroupAuthorized,
        lastError: res.ok ? null : res.error ?? 'Removal failed',
      });
      await this.repo.recordSyncAttempt({
        membershipId,
        action: 'REVOKE',
        syncStatus: nextSync,
        providerRef: res.providerRef,
        errorMessage: res.error,
      });
      return;
    }

    if (membership.status === MembershipStatus.ACTIVE) {
      const perm = await this.tgProvider.checkVipAdminPermissions(vipChatId);
      if (!perm.canManage) {
        await this.repo.recordSyncAttempt({
          membershipId,
          action: 'SYNC',
          syncStatus: TelegramSyncStatus.FAILED,
          errorMessage: perm.detail,
        });
        return;
      }
      await this.tgRepo.updateSyncState(membership.userId, {
        syncStatus: TelegramSyncStatus.SYNCHRONIZED,
        vipGroupAuthorized: true,
        lastError: null,
      });
      await this.repo.recordSyncAttempt({
        membershipId,
        action: 'SYNC',
        syncStatus: TelegramSyncStatus.SYNCHRONIZED,
        providerRef: this.tgProvider.isSimulated ? `mock-sync:${tg.telegramUserId}` : undefined,
      });
    }
  }
}
