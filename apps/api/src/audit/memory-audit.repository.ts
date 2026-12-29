import { Injectable } from '@nestjs/common';
import {
  AuditLogInput,
  AuditLogRecord,
  AuditQueryParams,
  AuditRepository,
  redactAuditMetadata,
} from './audit-repository.interface';

@Injectable()
export class MemoryAuditRepository implements AuditRepository {
  private readonly records: AuditLogRecord[] = [];
  private seq = 0n;

  public async create(input: AuditLogInput): Promise<void> {
    this.seq += 1n;
    this.records.push({
      id: this.seq.toString(),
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
      metadataRedactedJson: redactAuditMetadata(input.metadata),
      createdAt: new Date().toISOString(),
    });
  }

  public async findMany(params: AuditQueryParams): Promise<{ items: AuditLogRecord[]; total: number }> {
    const filtered = this.records.filter((rec) => {
      if (params.action && rec.action !== params.action) return false;
      if (params.actorUserId && rec.actorUserId !== params.actorUserId) return false;
      if (params.targetUserId && rec.targetUserId !== params.targetUserId) return false;
      if (params.resourceType && rec.resourceType !== params.resourceType) return false;
      if (params.outcome && rec.outcome !== params.outcome) return false;
      const ts = new Date(rec.createdAt).getTime();
      if (params.from && ts < params.from.getTime()) return false;
      if (params.to && ts > params.to.getTime()) return false;
      return true;
    });
    filtered.sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
    const start = (params.page - 1) * params.limit;
    return {
      total: filtered.length,
      items: filtered.slice(start, start + params.limit),
    };
  }
}
