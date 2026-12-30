import {
  MembershipDto,
  MembershipStatus,
  TelegramSyncStatus,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { MembershipRepository } from './membership-repository.interface';

function toDto(row: {
  id: string;
  userId: string;
  status: string;
  source: string;
  telegramSyncStatus: string;
  approvedById: string | null;
  reason: string | null;
  startsAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastSyncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  history?: Array<{
    id: string;
    fromStatus: string;
    toStatus: string;
    actorUserId: string | null;
    reason: string | null;
    createdAt: Date;
  }>;
  syncAttempts?: Array<{
    id: string;
    action: string;
    syncStatus: string;
    providerRef: string | null;
    errorMessage: string | null;
    attemptedAt: Date;
  }>;
}): MembershipDto {
  return {
    id: row.id,
    userId: row.userId,
    status: row.status as MembershipStatus,
    source: row.source,
    telegramSyncStatus: row.telegramSyncStatus as TelegramSyncStatus,
    approvedById: row.approvedById,
    reason: row.reason,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    history: row.history?.map((h) => ({
      id: h.id,
      fromStatus: h.fromStatus as MembershipStatus,
      toStatus: h.toStatus as MembershipStatus,
      actorUserId: h.actorUserId,
      reason: h.reason,
      createdAt: h.createdAt.toISOString(),
    })),
    syncAttempts: row.syncAttempts?.map((a) => ({
      id: a.id,
      action: a.action,
      syncStatus: a.syncStatus as TelegramSyncStatus,
      providerRef: a.providerRef,
      errorMessage: a.errorMessage,
      attemptedAt: a.attemptedAt.toISOString(),
    })),
  };
}

@Injectable()
export class PrismaMembershipRepository implements MembershipRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async getOrCreateForUser(userId: string): Promise<MembershipDto> {
    const row = await this.prisma.membership.upsert({
      where: { userId },
      update: {},
      create: { userId },
      include: {
        history: { orderBy: { createdAt: 'desc' }, take: 20 },
        syncAttempts: { orderBy: { attemptedAt: 'desc' }, take: 20 },
      },
    });
    return toDto(row);
  }

  public async findByUserId(userId: string): Promise<MembershipDto | null> {
    const row = await this.prisma.membership.findUnique({
      where: { userId },
      include: {
        history: { orderBy: { createdAt: 'desc' }, take: 20 },
        syncAttempts: { orderBy: { attemptedAt: 'desc' }, take: 20 },
      },
    });
    return row ? toDto(row) : null;
  }

  public async findById(id: string): Promise<MembershipDto | null> {
    const row = await this.prisma.membership.findUnique({
      where: { id },
      include: {
        history: { orderBy: { createdAt: 'desc' }, take: 20 },
        syncAttempts: { orderBy: { attemptedAt: 'desc' }, take: 20 },
      },
    });
    return row ? toDto(row) : null;
  }

  public async listAll(
    page: number,
    limit: number,
    status?: MembershipStatus,
  ): Promise<{ items: MembershipDto[]; total: number }> {
    const where = status ? { status } : {};
    const [rows, total] = await Promise.all([
      this.prisma.membership.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.membership.count({ where }),
    ]);
    return { items: rows.map(toDto), total };
  }

  public async findExpiredActive(now: Date): Promise<MembershipDto[]> {
    const rows = await this.prisma.membership.findMany({
      where: {
        status: MembershipStatus.ACTIVE,
        expiresAt: { not: null, lte: now },
      },
      take: 200,
    });
    return rows.map(toDto);
  }

  public async transitionStatus(input: {
    id: string;
    toStatus: MembershipStatus;
    actorUserId: string | null;
    reason: string;
    expiresAt?: Date | null;
    source?: string;
    telegramSyncStatus?: TelegramSyncStatus;
  }): Promise<MembershipDto> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.membership.findUniqueOrThrow({ where: { id: input.id } });
      await tx.membershipHistory.create({
        data: {
          membershipId: existing.id,
          fromStatus: existing.status,
          toStatus: input.toStatus,
          actorUserId: input.actorUserId,
          reason: input.reason,
        },
      });
      const updated = await tx.membership.update({
        where: { id: existing.id },
        data: {
          status: input.toStatus,
          reason: input.reason,
          ...(input.source ? { source: input.source } : {}),
          ...(input.toStatus === MembershipStatus.ACTIVE
            ? { approvedById: input.actorUserId, startsAt: existing.startsAt ?? new Date(), revokedAt: null }
            : {}),
          ...(input.toStatus === MembershipStatus.REVOKED ? { revokedAt: new Date() } : {}),
          ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
          ...(input.telegramSyncStatus
            ? { telegramSyncStatus: input.telegramSyncStatus, lastSyncedAt: new Date() }
            : {}),
        },
        include: {
          history: { orderBy: { createdAt: 'desc' }, take: 20 },
          syncAttempts: { orderBy: { attemptedAt: 'desc' }, take: 20 },
        },
      });
      return toDto(updated);
    });
  }

  public async recordSyncAttempt(input: {
    membershipId: string;
    action: string;
    syncStatus: TelegramSyncStatus;
    providerRef?: string | null;
    errorMessage?: string | null;
  }): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.membershipSyncAttempt.create({
        data: {
          membershipId: input.membershipId,
          action: input.action,
          syncStatus: input.syncStatus,
          providerRef: input.providerRef ?? null,
          errorMessage: input.errorMessage ?? null,
        },
      }),
      this.prisma.membership.update({
        where: { id: input.membershipId },
        data: { telegramSyncStatus: input.syncStatus, lastSyncedAt: new Date() },
      }),
    ]);
  }
}
