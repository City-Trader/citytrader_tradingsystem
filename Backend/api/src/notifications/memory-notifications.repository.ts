import {
  EconomicImpact,
  NotificationDeliveryStatus,
  NotificationDto,
  NotificationPreferenceDto,
  NotificationStatus,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  CreateNotificationInput,
  NotificationDeliveryRecord,
  NotificationsRepository,
  UpdatePreferencesInput,
} from './notifications-repository.interface';

function defaultPrefs(): NotificationPreferenceDto {
  return {
    enabled: true,
    currencies: ['USD'],
    minimumImpact: EconomicImpact.HIGH,
    reminderOffsetsMinutes: [60, 30, 15, 5, 0],
    timezone: 'UTC',
    quietHoursEnabled: false,
    quietHoursStart: null,
    quietHoursEnd: null,
    inAppEnabled: true,
    telegramEnabled: false,
    marketingOptIn: false,
    updatedAt: new Date().toISOString(),
  };
}

@Injectable()
export class MemoryNotificationsRepository implements NotificationsRepository {
  private seq = BigInt(0);
  private readonly byId = new Map<string, NotificationDto & { dedupeKey: string }>();
  private readonly byDedupe = new Map<string, string>();
  private readonly deliveries: NotificationDeliveryRecord[] = [];
  private readonly prefsByUser = new Map<string, NotificationPreferenceDto>();

  public async createIfAbsent(
    input: CreateNotificationInput,
  ): Promise<{ notification: NotificationDto; created: boolean }> {
    const existingId = this.byDedupe.get(input.dedupeKey);
    if (existingId) {
      const existing = this.byId.get(existingId)!;
      return { notification: this.strip(existing), created: false };
    }
    this.seq += BigInt(1);
    const now = new Date().toISOString();
    const rec: NotificationDto & { dedupeKey: string } = {
      id: randomUUID(),
      sequence: this.seq.toString(),
      channel: input.channel,
      category: input.category,
      type: input.type,
      title: input.title,
      body: input.body,
      payload: input.payload ?? null,
      status: input.status ?? NotificationStatus.PENDING,
      deliveryStatus: input.deliveryStatus ?? NotificationDeliveryStatus.PENDING,
      providerMessageId: null,
      attemptCount: 0,
      readAt: null,
      sentAt: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      dedupeKey: input.dedupeKey,
    };
    (rec as unknown as { userId: string }).userId = input.userId;
    this.byId.set(rec.id, rec);
    this.byDedupe.set(input.dedupeKey, rec.id);
    return { notification: this.strip(rec), created: true };
  }

  public async listForUser(
    userId: string,
    page: number,
    limit: number,
    unreadOnly?: boolean,
  ): Promise<{ items: NotificationDto[]; total: number }> {
    const all = Array.from(this.byId.values())
      .filter((r) => (r as unknown as { userId: string }).userId === userId)
      .filter((r) => (!unreadOnly ? true : r.readAt === null))
      .sort((a, b) => (BigInt(b.sequence) > BigInt(a.sequence) ? 1 : -1));
    const start = (page - 1) * limit;
    return { items: all.slice(start, start + limit).map((r) => this.strip(r)), total: all.length };
  }

  public async listSinceSequence(
    userId: string,
    sinceSeq: bigint,
    limit: number,
  ): Promise<NotificationDto[]> {
    return Array.from(this.byId.values())
      .filter(
        (r) =>
          (r as unknown as { userId: string }).userId === userId &&
          BigInt(r.sequence) > sinceSeq,
      )
      .sort((a, b) => (BigInt(a.sequence) > BigInt(b.sequence) ? 1 : -1))
      .slice(0, limit)
      .map((r) => this.strip(r));
  }

  public async findByIdForUser(id: string, userId: string): Promise<NotificationDto | null> {
    const found = this.byId.get(id);
    if (!found || (found as unknown as { userId: string }).userId !== userId) return null;
    return this.strip(found);
  }

  public async markRead(id: string, userId: string): Promise<NotificationDto | null> {
    const found = this.byId.get(id);
    if (!found || (found as unknown as { userId: string }).userId !== userId) return null;
    const now = new Date().toISOString();
    found.readAt = found.readAt ?? now;
    found.status = NotificationStatus.READ;
    found.updatedAt = now;
    return this.strip(found);
  }

  public async markAllRead(userId: string): Promise<number> {
    const now = new Date().toISOString();
    let count = 0;
    for (const r of this.byId.values()) {
      if ((r as unknown as { userId: string }).userId === userId && r.readAt === null) {
        r.readAt = now;
        r.status = NotificationStatus.READ;
        r.updatedAt = now;
        count += 1;
      }
    }
    return count;
  }

  public async unreadCount(userId: string): Promise<number> {
    let count = 0;
    for (const r of this.byId.values()) {
      if ((r as unknown as { userId: string }).userId === userId && r.readAt === null && r.deliveryStatus !== NotificationDeliveryStatus.CANCELLED) {
        count += 1;
      }
    }
    return count;
  }

  public async updateDeliveryState(
    notificationId: string,
    patch: {
      status: NotificationStatus;
      deliveryStatus: NotificationDeliveryStatus;
      providerMessageId?: string | null;
      errorMessage?: string | null;
      attemptCount?: number;
      sentAt?: Date | null;
    },
  ): Promise<NotificationDto | null> {
    const found = this.byId.get(notificationId);
    if (!found) return null;
    found.status = found.readAt ? NotificationStatus.READ : patch.status;
    found.deliveryStatus = patch.deliveryStatus;
    if (patch.providerMessageId !== undefined) found.providerMessageId = patch.providerMessageId;
    if (patch.errorMessage !== undefined) found.errorMessage = patch.errorMessage;
    if (patch.attemptCount !== undefined) found.attemptCount = patch.attemptCount;
    if (patch.sentAt !== undefined) found.sentAt = patch.sentAt ? patch.sentAt.toISOString() : null;
    found.updatedAt = new Date().toISOString();
    return this.strip(found);
  }

  public async recordDeliveryAttempt(input: {
    notificationId: string;
    channel: NotificationDto['channel'];
    status: NotificationDeliveryStatus;
    attemptNumber: number;
    providerMessageId?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    isUncertain?: boolean;
  }): Promise<NotificationDeliveryRecord> {
    const rec: NotificationDeliveryRecord = {
      id: randomUUID(),
      notificationId: input.notificationId,
      channel: input.channel,
      status: input.status,
      attemptNumber: input.attemptNumber,
      providerMessageId: input.providerMessageId ?? null,
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
      isUncertain: Boolean(input.isUncertain),
      attemptedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    };
    this.deliveries.push(rec);
    return rec;
  }

  public async getPreferences(userId: string): Promise<NotificationPreferenceDto> {
    const existing = this.prefsByUser.get(userId);
    if (existing) return { ...existing, currencies: [...existing.currencies], reminderOffsetsMinutes: [...existing.reminderOffsetsMinutes] };
    const created = defaultPrefs();
    this.prefsByUser.set(userId, created);
    return { ...created, currencies: [...created.currencies], reminderOffsetsMinutes: [...created.reminderOffsetsMinutes] };
  }

  public async updatePreferences(
    userId: string,
    patch: UpdatePreferencesInput,
  ): Promise<NotificationPreferenceDto> {
    const cur = await this.getPreferences(userId);
    const updated: NotificationPreferenceDto = {
      ...cur,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.currencies !== undefined
        ? { currencies: patch.currencies.map((c) => c.trim().toUpperCase()).filter(Boolean) }
        : {}),
      ...(patch.minimumImpact !== undefined ? { minimumImpact: patch.minimumImpact } : {}),
      ...(patch.reminderOffsetsMinutes !== undefined
        ? { reminderOffsetsMinutes: Array.from(new Set(patch.reminderOffsetsMinutes)).sort((a, b) => b - a) }
        : {}),
      ...(patch.timezone !== undefined ? { timezone: patch.timezone } : {}),
      ...(patch.quietHoursEnabled !== undefined ? { quietHoursEnabled: patch.quietHoursEnabled } : {}),
      ...(patch.quietHoursStart !== undefined ? { quietHoursStart: patch.quietHoursStart } : {}),
      ...(patch.quietHoursEnd !== undefined ? { quietHoursEnd: patch.quietHoursEnd } : {}),
      ...(patch.inAppEnabled !== undefined ? { inAppEnabled: patch.inAppEnabled } : {}),
      ...(patch.telegramEnabled !== undefined ? { telegramEnabled: patch.telegramEnabled } : {}),
      ...(patch.marketingOptIn !== undefined ? { marketingOptIn: patch.marketingOptIn } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.prefsByUser.set(userId, updated);
    return { ...updated, currencies: [...updated.currencies], reminderOffsetsMinutes: [...updated.reminderOffsetsMinutes] };
  }

  public async listUsersWithEnabledPreferences(): Promise<Array<{ userId: string; prefs: NotificationPreferenceDto }>> {
    return Array.from(this.prefsByUser.entries())
      .filter(([, p]) => p.enabled)
      .map(([userId, prefs]) => ({ userId, prefs }));
  }

  public async cancelPendingByDedupePrefix(prefix: string): Promise<number> {
    let count = 0;
    for (const r of this.byId.values()) {
      if (r.dedupeKey.startsWith(prefix) && r.deliveryStatus === NotificationDeliveryStatus.PENDING) {
        r.deliveryStatus = NotificationDeliveryStatus.CANCELLED;
        r.status = NotificationStatus.CANCELLED;
        r.updatedAt = new Date().toISOString();
        count += 1;
      }
    }
    return count;
  }

  public getDeliveriesFor(notificationId: string): NotificationDeliveryRecord[] {
    return this.deliveries.filter((d) => d.notificationId === notificationId);
  }

  private strip(rec: NotificationDto & { dedupeKey: string }): NotificationDto {
    const copy: Record<string, unknown> = { ...rec };
    delete copy.dedupeKey;
    delete copy.userId;
    return copy as unknown as NotificationDto;
  }
}
