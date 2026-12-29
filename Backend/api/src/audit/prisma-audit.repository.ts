import { AuditOutcome } from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  AuditLogInput,
  AuditLogRecord,
  AuditQueryParams,
  AuditRepository,
  redactAuditMetadata,
} from './audit-repository.interface';

@Injectable()
export class PrismaAuditRepository implements AuditRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async create(input: AuditLogInput): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        actorUserId: input.actorUserId ?? null,
        actorRole: input.actorRole ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        targetUserId: input.targetUserId ?? null,
        outcome: input.outcome,
        correlationId: input.correlationId,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadataRedactedJson: (redactAuditMetadata(input.metadata) ?? undefined) as
          | object
          | undefined,
      },
    });
  }

  public async findMany(params: AuditQueryParams): Promise<{ items: AuditLogRecord[]; total: number }> {
    const where = {
      ...(params.action ? { action: params.action } : {}),
      ...(params.actorUserId ? { actorUserId: params.actorUserId } : {}),
      ...(params.targetUserId ? { targetUserId: params.targetUserId } : {}),
      ...(params.resourceType ? { resourceType: params.resourceType } : {}),
      ...(params.outcome ? { outcome: params.outcome } : {}),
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
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      total,
      items: rows.map((row) => ({
        id: row.id.toString(),
        actorUserId: row.actorUserId,
        actorRole: row.actorRole,
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        targetUserId: row.targetUserId,
        outcome: row.outcome as AuditOutcome,
        correlationId: row.correlationId,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        metadataRedactedJson: (row.metadataRedactedJson as Record<string, unknown> | null) ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }
}
