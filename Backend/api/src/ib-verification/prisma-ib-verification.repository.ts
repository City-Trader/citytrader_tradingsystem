import {
  ErrorCode,
  IBVerificationDto,
  IBVerificationMethod,
  IBVerificationStatus,
  NotificationChannel,
  RoleName,
} from '@bui-help/shared-types';
import { NotificationStatus, NotificationType, Prisma } from '@bui-help/database';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { PrismaService } from '../database/prisma.service';
import {
  CreateIbVerificationInput,
  IbVerificationListParams,
  IbVerificationRepository,
  TransitionIbInput,
  TransitionIbResult,
} from './ib-verification-repository.interface';

const IB_INCLUDE = {
  reviews: {
    orderBy: { createdAt: 'desc' as const },
  },
};

type PrismaIbWithReviews = Prisma.IBVerificationGetPayload<{ include: typeof IB_INCLUDE }>;

function mapIb(row: PrismaIbWithReviews): IBVerificationDto {
  return {
    id: row.id,
    userId: row.userId,
    mt5AccountId: row.mt5AccountId,
    brokerServer: row.brokerServerName,
    email: row.submittedEmail,
    status: row.status as IBVerificationStatus,
    verificationMethod: row.method as IBVerificationMethod,
    providerReference: row.providerReference,
    evidenceReference: row.evidenceReference,
    evidenceNotes: row.evidenceNotes,
    rejectionReason: row.rejectionReason,
    revocationReason: row.revocationReason,
    reviewedById: row.reviewedById,
    submittedAt: row.createdAt.toISOString(),
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    isSimulated: row.method === IBVerificationMethod.MOCK_PROVIDER,
    reviews: row.reviews.map((r) => ({
      id: r.id,
      fromStatus: r.fromStatus as IBVerificationStatus,
      toStatus: r.toStatus as IBVerificationStatus,
      decision: r.decision,
      reviewerId: r.reviewerId,
      reason: r.reason,
      evidenceReference: r.evidenceReference,
      notes: r.notes,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

@Injectable()
export class PrismaIbVerificationRepository implements IbVerificationRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async createPending(input: CreateIbVerificationInput): Promise<IBVerificationDto> {
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const record = await tx.iBVerification.create({
          data: {
            userId: input.userId,
            mt5AccountId: input.mt5AccountId,
            brokerServerName: input.brokerServerName,
            submittedEmail: input.submittedEmail,
            status: IBVerificationStatus.PENDING,
            method: input.method,
            providerReference: input.providerReference,
            evidenceNotes: input.evidenceNotes,
          },
        });
        await tx.iBVerificationReview.create({
          data: {
            verificationId: record.id,
            reviewerId: null,
            fromStatus: IBVerificationStatus.PENDING,
            toStatus: IBVerificationStatus.PENDING,
            decision: 'SUBMITTED',
            notes: input.evidenceNotes,
          },
        });
        return tx.iBVerification.findUniqueOrThrow({
          where: { id: record.id },
          include: IB_INCLUDE,
        });
      });
      return mapIb(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppException(
          ErrorCode.IB_ALREADY_PENDING,
          'You already have a pending IB verification request.',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  public async findLatestForUser(userId: string): Promise<IBVerificationDto | null> {
    const row = await this.prisma.iBVerification.findFirst({
      where: { userId },
      include: IB_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return row ? mapIb(row) : null;
  }

  public async findHistoryForUser(userId: string): Promise<IBVerificationDto[]> {
    const rows = await this.prisma.iBVerification.findMany({
      where: { userId },
      include: IB_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(mapIb);
  }

  public async findById(id: string): Promise<IBVerificationDto | null> {
    const row = await this.prisma.iBVerification.findUnique({
      where: { id },
      include: IB_INCLUDE,
    });
    return row ? mapIb(row) : null;
  }

  public async hasActivePendingForUser(userId: string): Promise<boolean> {
    const count = await this.prisma.iBVerification.count({
      where: { userId, status: IBVerificationStatus.PENDING },
    });
    return count > 0;
  }

  public async findVerifiedClaimForAccount(
    mt5AccountId: string,
    brokerServerName: string,
  ): Promise<{ id: string; userId: string } | null> {
    return this.prisma.iBVerification.findFirst({
      where: {
        mt5AccountId,
        brokerServerName,
        status: IBVerificationStatus.VERIFIED,
      },
      select: { id: true, userId: true },
    });
  }

  public async listForAdmin(
    params: IbVerificationListParams,
  ): Promise<{ items: IBVerificationDto[]; total: number }> {
    const where: Prisma.IBVerificationWhereInput = {
      ...(params.status ? { status: params.status } : {}),
      ...(params.mt5AccountId
        ? { mt5AccountId: { contains: params.mt5AccountId, mode: 'insensitive' } }
        : {}),
      ...(params.from || params.to
        ? {
            createdAt: {
              ...(params.from ? { gte: params.from } : {}),
              ...(params.to ? { lte: params.to } : {}),
            },
          }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.iBVerification.findMany({
        where,
        include: IB_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.iBVerification.count({ where }),
    ]);

    return { items: rows.map(mapIb), total };
  }

  public async transitionAtomic(input: TransitionIbInput): Promise<TransitionIbResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await tx.iBVerification.findUnique({ where: { id: input.id } });
        if (!current) {
          return { ok: false, error: 'NOT_FOUND' };
        }
        if (current.status !== input.expectedFromStatus) {
          return { ok: false, error: 'INVALID_TRANSITION' };
        }

        if (input.toStatus === IBVerificationStatus.VERIFIED) {
          const conflict = await tx.iBVerification.findFirst({
            where: {
              mt5AccountId: current.mt5AccountId,
              brokerServerName: current.brokerServerName,
              status: IBVerificationStatus.VERIFIED,
              NOT: { id: current.id },
            },
          });
          if (conflict) {
            return { ok: false, error: 'ACCOUNT_CONFLICT' };
          }
        }

        const updated = await tx.iBVerification.updateMany({
          where: { id: input.id, status: input.expectedFromStatus },
          data: {
            status: input.toStatus,
            reviewedById: input.reviewerId,
            ...(input.toStatus === IBVerificationStatus.VERIFIED
              ? {
                  verifiedAt: input.now,
                  evidenceReference: input.evidenceReference ?? null,
                  evidenceNotes: input.notes ?? current.evidenceNotes,
                }
              : {}),
            ...(input.toStatus === IBVerificationStatus.REJECTED
              ? { rejectionReason: input.reason ?? null }
              : {}),
            ...(input.toStatus === IBVerificationStatus.REVOKED
              ? { revokedAt: input.now, revocationReason: input.reason ?? null }
              : {}),
          },
        });

        if (updated.count === 0) {
          return { ok: false, error: 'INVALID_TRANSITION' };
        }

        await tx.iBVerificationReview.create({
          data: {
            verificationId: current.id,
            reviewerId: input.reviewerId,
            fromStatus: input.expectedFromStatus,
            toStatus: input.toStatus,
            decision: input.decision,
            reason: input.reason ?? null,
            evidenceReference: input.evidenceReference ?? null,
            notes: input.notes ?? null,
          },
        });

        // Synchronize IB_VERIFIED_MEMBER role atomically (NEVER touches ADMIN/SUPER_ADMIN or trading).
        const ibRole = await tx.role.upsert({
          where: { name: RoleName.IB_VERIFIED_MEMBER },
          update: {},
          create: {
            name: RoleName.IB_VERIFIED_MEMBER,
            description: 'Verified City Trader Community IB member (does NOT grant trading permission).',
          },
        });

        if (input.toStatus === IBVerificationStatus.VERIFIED) {
          await tx.userRole.upsert({
            where: { userId_roleId: { userId: current.userId, roleId: ibRole.id } },
            update: {},
            create: {
              userId: current.userId,
              roleId: ibRole.id,
              grantedById: input.reviewerId,
            },
          });
        } else if (input.toStatus === IBVerificationStatus.REVOKED) {
          await tx.userRole.deleteMany({
            where: { userId: current.userId, roleId: ibRole.id },
          });
        }

        await tx.notification.upsert({
          where: { dedupeKey: input.notificationDedupeKey },
          update: {},
          create: {
            userId: current.userId,
            channel: NotificationChannel.IN_APP,
            type: NotificationType.IB_VERIFICATION,
            title: input.notificationTitle,
            body: input.notificationBody,
            dedupeKey: input.notificationDedupeKey,
            status: NotificationStatus.SENT,
            sentAt: input.now,
          },
        });

        const fresh = await tx.iBVerification.findUniqueOrThrow({
          where: { id: input.id },
          include: IB_INCLUDE,
        });
        return { ok: true, record: mapIb(fresh) };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { ok: false, error: 'ACCOUNT_CONFLICT' };
      }
      throw error;
    }
  }
}
