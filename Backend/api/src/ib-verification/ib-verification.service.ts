import {
  AuditOutcome,
  ErrorCode,
  IBVerificationDto,
  IBVerificationMethod,
  IBVerificationStatus,
  RoleName,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AUTH_EVENTS_CHANNEL } from '../auth/guards/auth.guards';
import { normalizeEmail } from '../auth/crypto.util';
import {
  IB_VERIFICATION_PROVIDER,
  IBVerificationProvider,
} from '../broker/interfaces/ib-verification-provider.interface';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { EmailService } from '../email/email.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../users/identity-repository.interface';
import {
  ApproveIbVerificationDto,
  RejectOrRevokeIbDto,
  SubmitIbVerificationDto,
} from './dto/ib-verification.dto';
import {
  IB_VERIFICATION_REPOSITORY,
  IbVerificationListParams,
  IbVerificationRepository,
} from './ib-verification-repository.interface';

interface ActorCtx {
  userId: string;
  roles: RoleName[];
  requestId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

@Injectable()
export class IbVerificationService {
  constructor(
    @Inject(IB_VERIFICATION_REPOSITORY) private readonly repo: IbVerificationRepository,
    @Inject(IB_VERIFICATION_PROVIDER) private readonly provider: IBVerificationProvider,
    @Inject(IDENTITY_REPOSITORY) private readonly identityRepo: IdentityRepository,
    private readonly audit: AuditService,
    private readonly emailService: EmailService,
    private readonly config: AppConfigService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public async submit(dto: SubmitIbVerificationDto, ctx: ActorCtx): Promise<IBVerificationDto> {
    const mt5AccountId = dto.mt5AccountId.trim();
    const brokerServer = dto.brokerServer.trim();
    const submittedEmail = normalizeEmail(dto.email);

    if (await this.repo.hasActivePendingForUser(ctx.userId)) {
      throw new AppException(
        ErrorCode.IB_ALREADY_PENDING,
        'You already have a pending IB verification request.',
        HttpStatus.CONFLICT,
      );
    }

    // Prevent claiming an MT5 account already VERIFIED for another user (without leaking owner info).
    const existingClaim = await this.repo.findVerifiedClaimForAccount(mt5AccountId, brokerServer);
    if (existingClaim && existingClaim.userId !== ctx.userId) {
      await this.audit.log({
        actorUserId: ctx.userId,
        actorRole: ctx.roles.join(','),
        action: 'IB_VERIFICATION_SUBMITTED',
        resourceType: 'IB_VERIFICATION',
        outcome: AuditOutcome.DENIED,
        correlationId: ctx.requestId,
        ipAddress: ctx.ipAddress ?? null,
        metadata: { reason: 'ACCOUNT_ALREADY_VERIFIED_BY_ANOTHER_USER' },
      });
      throw new AppException(
        ErrorCode.IB_ACCOUNT_CONFLICT,
        'This MT5 account cannot be claimed automatically. Please contact support for ownership dispute review.',
        HttpStatus.CONFLICT,
      );
    }

    // Run configured provider check (throws PROVIDER_NOT_CONFIGURED if official Lirunex API selected without access).
    const providerResult = await this.provider.verifyMembership({
      mt5AccountId,
      brokerServerName: brokerServer,
      email: submittedEmail,
    });

    const method =
      this.config.ibVerificationProvider === 'MOCK'
        ? IBVerificationMethod.MOCK_PROVIDER
        : this.config.ibVerificationProvider === 'LIRUNEX_PARTNER_API'
          ? IBVerificationMethod.LIRUNEX_PARTNER_API
          : IBVerificationMethod.MANUAL_ADMIN_REVIEW;

    const record = await this.repo.createPending({
      userId: ctx.userId,
      mt5AccountId,
      brokerServerName: brokerServer,
      submittedEmail,
      method,
      providerReference: providerResult.providerReference ?? null,
      evidenceNotes: providerResult.evidenceNote,
    });

    await this.audit.log({
      actorUserId: ctx.userId,
      actorRole: ctx.roles.join(','),
      targetUserId: ctx.userId,
      action: 'IB_VERIFICATION_SUBMITTED',
      resourceType: 'IB_VERIFICATION',
      resourceId: record.id,
      outcome: AuditOutcome.SUCCESS,
      correlationId: ctx.requestId,
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
      metadata: { brokerServer, method },
    });

    // Omit internal userId in self-service response.
    const { userId: _omit, ...safe } = record;
    return safe;
  }

  public async getMyStatus(userId: string): Promise<IBVerificationDto | { status: 'NONE' }> {
    const latest = await this.repo.findLatestForUser(userId);
    if (!latest) {
      return { status: 'NONE' };
    }
    const { userId: _omit, ...safe } = latest;
    return safe;
  }

  public async getMyHistory(userId: string): Promise<IBVerificationDto[]> {
    const list = await this.repo.findHistoryForUser(userId);
    return list.map(({ userId: _omit, ...safe }) => safe);
  }

  // ---- Admin Review Operations ----

  public async listForAdmin(params: IbVerificationListParams) {
    return this.repo.listForAdmin(params);
  }

  public async getByIdForAdmin(id: string): Promise<IBVerificationDto> {
    const rec = await this.repo.findById(id);
    if (!rec) {
      throw new AppException(
        ErrorCode.NOT_FOUND,
        'IB verification request not found.',
        HttpStatus.NOT_FOUND,
      );
    }
    return rec;
  }

  public async approve(
    id: string,
    dto: ApproveIbVerificationDto,
    admin: ActorCtx,
  ): Promise<IBVerificationDto> {
    const now = new Date();
    const res = await this.repo.transitionAtomic({
      id,
      expectedFromStatus: IBVerificationStatus.PENDING,
      toStatus: IBVerificationStatus.VERIFIED,
      decision: 'APPROVED',
      reviewerId: admin.userId,
      evidenceReference: dto.evidenceReference.trim(),
      notes: dto.notes?.trim(),
      notificationTitle: 'IB Verification Approved',
      notificationBody:
        'Your IB membership verification has been approved. Note: this does NOT authorize MT5 trade execution.',
      notificationDedupeKey: `ib-approved:${id}`,
      now,
    });

    this.throwIfTransitionFailed(res, 'approve');
    if (!res.ok) throw new Error('unreachable');

    await this.audit.log({
      actorUserId: admin.userId,
      actorRole: admin.roles.join(','),
      targetUserId: res.record.userId ?? null,
      action: 'IB_VERIFICATION_APPROVED',
      resourceType: 'IB_VERIFICATION',
      resourceId: id,
      outcome: AuditOutcome.SUCCESS,
      correlationId: admin.requestId,
      ipAddress: admin.ipAddress ?? null,
      userAgent: admin.userAgent ?? null,
      metadata: { evidenceReference: dto.evidenceReference.trim() },
    });

    if (res.record.userId) {
      await this.bus.publish(
        AUTH_EVENTS_CHANNEL,
        JSON.stringify({ userId: res.record.userId, reason: 'IB_VERIFICATION_APPROVED' }),
      );
      const owner = await this.identityRepo.findUserById(res.record.userId);
      if (owner) {
        await this.emailService.sendIbDecisionEmail(owner.email, 'APPROVED');
      }
    }

    return res.record;
  }

  public async reject(
    id: string,
    dto: RejectOrRevokeIbDto,
    admin: ActorCtx,
  ): Promise<IBVerificationDto> {
    const now = new Date();
    const res = await this.repo.transitionAtomic({
      id,
      expectedFromStatus: IBVerificationStatus.PENDING,
      toStatus: IBVerificationStatus.REJECTED,
      decision: 'REJECTED',
      reviewerId: admin.userId,
      reason: dto.reason.trim(),
      evidenceReference: dto.evidenceReference?.trim(),
      notificationTitle: 'IB Verification Rejected',
      notificationBody: `Your IB verification request was rejected. Reason: ${dto.reason.trim()}`,
      notificationDedupeKey: `ib-rejected:${id}`,
      now,
    });

    this.throwIfTransitionFailed(res, 'reject');
    if (!res.ok) throw new Error('unreachable');

    await this.audit.log({
      actorUserId: admin.userId,
      actorRole: admin.roles.join(','),
      targetUserId: res.record.userId ?? null,
      action: 'IB_VERIFICATION_REJECTED',
      resourceType: 'IB_VERIFICATION',
      resourceId: id,
      outcome: AuditOutcome.SUCCESS,
      correlationId: admin.requestId,
      ipAddress: admin.ipAddress ?? null,
      userAgent: admin.userAgent ?? null,
      metadata: { reason: dto.reason.trim() },
    });

    if (res.record.userId) {
      const owner = await this.identityRepo.findUserById(res.record.userId);
      if (owner) {
        await this.emailService.sendIbDecisionEmail(owner.email, 'REJECTED', dto.reason.trim());
      }
    }

    return res.record;
  }

  public async revoke(
    id: string,
    dto: RejectOrRevokeIbDto,
    admin: ActorCtx,
  ): Promise<IBVerificationDto> {
    const now = new Date();
    const res = await this.repo.transitionAtomic({
      id,
      expectedFromStatus: IBVerificationStatus.VERIFIED,
      toStatus: IBVerificationStatus.REVOKED,
      decision: 'REVOKED',
      reviewerId: admin.userId,
      reason: dto.reason.trim(),
      evidenceReference: dto.evidenceReference?.trim(),
      notificationTitle: 'IB Membership Revoked',
      notificationBody: `Your IB membership verification has been revoked. Reason: ${dto.reason.trim()}`,
      notificationDedupeKey: `ib-revoked:${id}:${now.getTime()}`,
      now,
    });

    this.throwIfTransitionFailed(res, 'revoke');
    if (!res.ok) throw new Error('unreachable');

    await this.audit.log({
      actorUserId: admin.userId,
      actorRole: admin.roles.join(','),
      targetUserId: res.record.userId ?? null,
      action: 'IB_VERIFICATION_REVOKED',
      resourceType: 'IB_VERIFICATION',
      resourceId: id,
      outcome: AuditOutcome.SUCCESS,
      correlationId: admin.requestId,
      ipAddress: admin.ipAddress ?? null,
      userAgent: admin.userAgent ?? null,
      metadata: { reason: dto.reason.trim() },
    });

    if (res.record.userId) {
      await this.bus.publish(
        AUTH_EVENTS_CHANNEL,
        JSON.stringify({ userId: res.record.userId, reason: 'IB_VERIFICATION_REVOKED' }),
      );
      const owner = await this.identityRepo.findUserById(res.record.userId);
      if (owner) {
        await this.emailService.sendIbDecisionEmail(owner.email, 'REVOKED', dto.reason.trim());
      }
    }

    return res.record;
  }

  private throwIfTransitionFailed(
    res: { ok: true } | { ok: false; error: 'NOT_FOUND' | 'INVALID_TRANSITION' | 'ACCOUNT_CONFLICT' },
    op: string,
  ): void {
    if (res.ok) return;
    if (res.error === 'NOT_FOUND') {
      throw new AppException(
        ErrorCode.NOT_FOUND,
        'IB verification request not found.',
        HttpStatus.NOT_FOUND,
      );
    }
    if (res.error === 'ACCOUNT_CONFLICT') {
      throw new AppException(
        ErrorCode.IB_ACCOUNT_CONFLICT,
        'This MT5 account is already verified under another user.',
        HttpStatus.CONFLICT,
      );
    }
    throw new AppException(
      ErrorCode.INVALID_IB_TRANSITION,
      `Cannot ${op} verification request from its current status.`,
      HttpStatus.CONFLICT,
    );
  }
}
