import {
  ErrorCode,
  IBVerificationDto,
  IBVerificationMethod,
  IBVerificationStatus,
  RoleName,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AppException } from '../common/exceptions/app.exception';
import {
  IDENTITY_REPOSITORY,
  IdentityRepository,
} from '../users/identity-repository.interface';
import { MemoryIdentityRepository } from '../users/memory-identity.repository';
import {
  CreateIbVerificationInput,
  IbVerificationListParams,
  IbVerificationRepository,
  TransitionIbInput,
  TransitionIbResult,
} from './ib-verification-repository.interface';

@Injectable()
export class MemoryIbVerificationRepository implements IbVerificationRepository {
  public readonly records = new Map<string, IBVerificationDto>();

  constructor(@Inject(IDENTITY_REPOSITORY) private readonly identityRepo: IdentityRepository) {
    if (identityRepo instanceof MemoryIdentityRepository) {
      identityRepo.setIbStatusResolver((userId) => this.computeIbStatus(userId));
    }
  }

  private computeIbStatus(userId: string): IBVerificationStatus | 'NONE' {
    const mine = Array.from(this.records.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    if (mine.length === 0) return 'NONE';
    if (mine.some((r) => r.status === IBVerificationStatus.VERIFIED)) {
      return IBVerificationStatus.VERIFIED;
    }
    if (mine.some((r) => r.status === IBVerificationStatus.PENDING)) {
      return IBVerificationStatus.PENDING;
    }
    return mine[0].status;
  }

  private clone(r: IBVerificationDto): IBVerificationDto {
    return {
      ...r,
      reviews: r.reviews ? r.reviews.map((rev) => ({ ...rev })) : [],
    };
  }

  public async createPending(input: CreateIbVerificationInput): Promise<IBVerificationDto> {
    if (await this.hasActivePendingForUser(input.userId)) {
      throw new AppException(
        ErrorCode.IB_ALREADY_PENDING,
        'You already have a pending IB verification request.',
        HttpStatus.CONFLICT,
      );
    }
    const nowIso = new Date().toISOString();
    const record: IBVerificationDto = {
      id: randomUUID(),
      userId: input.userId,
      mt5AccountId: input.mt5AccountId,
      brokerServer: input.brokerServerName,
      email: input.submittedEmail,
      status: IBVerificationStatus.PENDING,
      verificationMethod: input.method,
      providerReference: input.providerReference,
      evidenceReference: null,
      evidenceNotes: input.evidenceNotes,
      rejectionReason: null,
      revocationReason: null,
      reviewedById: null,
      submittedAt: nowIso,
      verifiedAt: null,
      revokedAt: null,
      updatedAt: nowIso,
      isSimulated: input.method === IBVerificationMethod.MOCK_PROVIDER,
      reviews: [
        {
          id: randomUUID(),
          fromStatus: IBVerificationStatus.PENDING,
          toStatus: IBVerificationStatus.PENDING,
          decision: 'SUBMITTED',
          reviewerId: null,
          reason: null,
          evidenceReference: null,
          notes: input.evidenceNotes,
          createdAt: nowIso,
        },
      ],
    };
    this.records.set(record.id, record);
    return this.clone(record);
  }

  public async findLatestForUser(userId: string): Promise<IBVerificationDto | null> {
    const history = await this.findHistoryForUser(userId);
    return history[0] ?? null;
  }

  public async findHistoryForUser(userId: string): Promise<IBVerificationDto[]> {
    return Array.from(this.records.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime())
      .map((r) => this.clone(r));
  }

  public async findById(id: string): Promise<IBVerificationDto | null> {
    const rec = this.records.get(id);
    return rec ? this.clone(rec) : null;
  }

  public async hasActivePendingForUser(userId: string): Promise<boolean> {
    for (const r of this.records.values()) {
      if (r.userId === userId && r.status === IBVerificationStatus.PENDING) return true;
    }
    return false;
  }

  public async findVerifiedClaimForAccount(
    mt5AccountId: string,
    brokerServerName: string,
  ): Promise<{ id: string; userId: string } | null> {
    for (const r of this.records.values()) {
      if (
        r.mt5AccountId === mt5AccountId &&
        r.brokerServer === brokerServerName &&
        r.status === IBVerificationStatus.VERIFIED &&
        r.userId
      ) {
        return { id: r.id, userId: r.userId };
      }
    }
    return null;
  }

  public async listForAdmin(
    params: IbVerificationListParams,
  ): Promise<{ items: IBVerificationDto[]; total: number }> {
    const acct = params.mt5AccountId?.toLowerCase();
    const filtered = Array.from(this.records.values())
      .filter((r) => {
        if (params.status && r.status !== params.status) return false;
        if (acct && !r.mt5AccountId.toLowerCase().includes(acct)) return false;
        const ts = new Date(r.submittedAt).getTime();
        if (params.from && ts < params.from.getTime()) return false;
        if (params.to && ts > params.to.getTime()) return false;
        return true;
      })
      .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

    const start = (params.page - 1) * params.limit;
    return {
      total: filtered.length,
      items: filtered.slice(start, start + params.limit).map((r) => this.clone(r)),
    };
  }

  public async transitionAtomic(input: TransitionIbInput): Promise<TransitionIbResult> {
    const current = this.records.get(input.id);
    if (!current) {
      return { ok: false, error: 'NOT_FOUND' };
    }
    if (current.status !== input.expectedFromStatus) {
      return { ok: false, error: 'INVALID_TRANSITION' };
    }
    if (input.toStatus === IBVerificationStatus.VERIFIED) {
      const conflict = await this.findVerifiedClaimForAccount(
        current.mt5AccountId,
        current.brokerServer,
      );
      if (conflict && conflict.id !== current.id) {
        return { ok: false, error: 'ACCOUNT_CONFLICT' };
      }
    }

    const nowIso = input.now.toISOString();
    current.status = input.toStatus;
    current.reviewedById = input.reviewerId;
    current.updatedAt = nowIso;
    if (input.toStatus === IBVerificationStatus.VERIFIED) {
      current.verifiedAt = nowIso;
      current.evidenceReference = input.evidenceReference ?? null;
      if (input.notes) current.evidenceNotes = input.notes;
    } else if (input.toStatus === IBVerificationStatus.REJECTED) {
      current.rejectionReason = input.reason ?? null;
    } else if (input.toStatus === IBVerificationStatus.REVOKED) {
      current.revokedAt = nowIso;
      current.revocationReason = input.reason ?? null;
    }

    current.reviews = [
      {
        id: randomUUID(),
        fromStatus: input.expectedFromStatus,
        toStatus: input.toStatus,
        decision: input.decision,
        reviewerId: input.reviewerId,
        reason: input.reason ?? null,
        evidenceReference: input.evidenceReference ?? null,
        notes: input.notes ?? null,
        createdAt: nowIso,
      },
      ...(current.reviews ?? []),
    ];

    if (current.userId) {
      if (input.toStatus === IBVerificationStatus.VERIFIED) {
        await this.identityRepo.assignRole(current.userId, RoleName.IB_VERIFIED_MEMBER, input.reviewerId);
      } else if (input.toStatus === IBVerificationStatus.REVOKED) {
        await this.identityRepo.removeRole(current.userId, RoleName.IB_VERIFIED_MEMBER);
      }
    }

    return { ok: true, record: this.clone(current) };
  }
}
