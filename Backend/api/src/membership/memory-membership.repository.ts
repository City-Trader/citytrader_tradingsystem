import {
  MembershipDto,
  MembershipStatus,
  TelegramSyncStatus,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { MembershipRepository } from './membership-repository.interface';

@Injectable()
export class MemoryMembershipRepository implements MembershipRepository {
  private readonly byUserId = new Map<string, MembershipDto>();
  private readonly byId = new Map<string, MembershipDto>();

  public async getOrCreateForUser(userId: string): Promise<MembershipDto> {
    const existing = this.byUserId.get(userId);
    if (existing) return this.clone(existing);
    const now = new Date().toISOString();
    const rec: MembershipDto = {
      id: randomUUID(),
      userId,
      status: MembershipStatus.PENDING,
      source: 'ADMIN_GRANT',
      telegramSyncStatus: TelegramSyncStatus.NOT_LINKED,
      approvedById: null,
      reason: null,
      startsAt: null,
      expiresAt: null,
      revokedAt: null,
      lastSyncedAt: null,
      createdAt: now,
      updatedAt: now,
      history: [],
      syncAttempts: [],
    };
    this.byUserId.set(userId, rec);
    this.byId.set(rec.id, rec);
    return this.clone(rec);
  }

  public async findByUserId(userId: string): Promise<MembershipDto | null> {
    const found = this.byUserId.get(userId);
    return found ? this.clone(found) : null;
  }

  public async findById(id: string): Promise<MembershipDto | null> {
    const found = this.byId.get(id);
    return found ? this.clone(found) : null;
  }

  public async listAll(
    page: number,
    limit: number,
    status?: MembershipStatus,
  ): Promise<{ items: MembershipDto[]; total: number }> {
    const all = Array.from(this.byId.values())
      .filter((m) => (!status ? true : m.status === status))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const start = (page - 1) * limit;
    return { items: all.slice(start, start + limit).map((m) => this.clone(m)), total: all.length };
  }

  public async findExpiredActive(now: Date): Promise<MembershipDto[]> {
    const cutoff = now.getTime();
    return Array.from(this.byId.values())
      .filter(
        (m) =>
          m.status === MembershipStatus.ACTIVE &&
          m.expiresAt !== null &&
          new Date(m.expiresAt).getTime() <= cutoff,
      )
      .map((m) => this.clone(m));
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
    const rec = this.byId.get(input.id)!;
    const now = new Date().toISOString();
    rec.history = rec.history ?? [];
    rec.history.unshift({
      id: randomUUID(),
      fromStatus: rec.status,
      toStatus: input.toStatus,
      actorUserId: input.actorUserId,
      reason: input.reason,
      createdAt: now,
    });
    rec.status = input.toStatus;
    rec.reason = input.reason;
    if (input.source) rec.source = input.source;
    if (input.toStatus === MembershipStatus.ACTIVE) {
      rec.approvedById = input.actorUserId;
      rec.startsAt = rec.startsAt ?? now;
      rec.revokedAt = null;
    }
    if (input.toStatus === MembershipStatus.REVOKED) {
      rec.revokedAt = now;
    }
    if (input.expiresAt !== undefined) {
      rec.expiresAt = input.expiresAt ? input.expiresAt.toISOString() : null;
    }
    if (input.telegramSyncStatus) {
      rec.telegramSyncStatus = input.telegramSyncStatus;
      rec.lastSyncedAt = now;
    }
    rec.updatedAt = now;
    return this.clone(rec);
  }

  public async recordSyncAttempt(input: {
    membershipId: string;
    action: string;
    syncStatus: TelegramSyncStatus;
    providerRef?: string | null;
    errorMessage?: string | null;
  }): Promise<void> {
    const rec = this.byId.get(input.membershipId);
    if (!rec) return;
    const now = new Date().toISOString();
    rec.syncAttempts = rec.syncAttempts ?? [];
    rec.syncAttempts.unshift({
      id: randomUUID(),
      action: input.action,
      syncStatus: input.syncStatus,
      providerRef: input.providerRef ?? null,
      errorMessage: input.errorMessage ?? null,
      attemptedAt: now,
    });
    rec.telegramSyncStatus = input.syncStatus;
    rec.lastSyncedAt = now;
    rec.updatedAt = now;
  }

  private clone(m: MembershipDto): MembershipDto {
    return {
      ...m,
      history: m.history ? [...m.history] : [],
      syncAttempts: m.syncAttempts ? [...m.syncAttempts] : [],
    };
  }
}
