import {
  EconomicImpact,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationDto,
  NotificationPreferenceDto,
  NotificationStatus,
  NotificationType,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  CreateNotificationInput,
  NotificationDeliveryRecord,
  NotificationsRepository,
  UpdatePreferencesInput,
} from './notifications-repository.interface';

function toDto(row: {
  id: string;
  sequence: bigint;
  channel: string;
  category: string;
  type: string;
  title: string;
  body: string;
  payloadJson: unknown;
  status: string;
  deliveryStatus: string;
  providerMessageId: string | null;
  attemptCount: number;
  readAt: Date | null;
  sentAt: Date | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
}): NotificationDto {
  return {
    id: row.id,
    sequence: row.sequence.toString(),
    channel: row.channel as NotificationChannel,
    category: row.category as NotificationCategory,
    type: row.type as NotificationType,
    title: row.title,
    body: row.body,
    payload: (row.payloadJson as Record<string, unknown>) ?? null,
    status: row.status as NotificationStatus,
    deliveryStatus: row.deliveryStatus as NotificationDeliveryStatus,
    providerMessageId: row.providerMessageId,
    attemptCount: row.attemptCount,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toPrefsDto(row: {
  enabled: boolean;
  currencies: string[];
  minimumImpact: string;
  reminderOffsetsMinutes: number[];
  timezone: string;
  quietHoursEnabled: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  inAppEnabled: boolean;
  telegramEnabled: boolean;
  marketingOptIn: boolean;
  updatedAt: Date;
}): NotificationPreferenceDto {
  return {
    enabled: row.enabled,
    currencies: row.currencies,
    minimumImpact: row.minimumImpact as EconomicImpact,
    reminderOffsetsMinutes: row.reminderOffsetsMinutes,
    timezone: row.timezone,
    quietHoursEnabled: row.quietHoursEnabled,
    quietHoursStart: row.quietHoursStart,
    quietHoursEnd: row.quietHoursEnd,
    inAppEnabled: row.inAppEnabled,
    telegramEnabled: row.telegramEnabled,
    marketingOptIn: row.marketingOptIn,
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class PrismaNotificationsRepository implements NotificationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async createIfAbsent(
    input: CreateNotificationInput,
  ): Promise<{ notification: NotificationDto; created: boolean }> {
    const existing = await this.prisma.notification.findUnique({
      where: { dedupeKey: input.dedupeKey },
    });
    if (existing) return { notification: toDto(existing), created: false };

    try {
      const created = await this.prisma.notification.create({
        data: {
          userId: input.userId,
          channel: input.channel,
          category: input.category,
          type: input.type,
          title: input.title,
          body: input.body,
          payloadJson: (input.payload ?? undefined) as object | undefined,
          dedupeKey: input.dedupeKey,
          status: input.status ?? NotificationStatus.PENDING,
          deliveryStatus: input.deliveryStatus ?? NotificationDeliveryStatus.PENDING,
        },
      });
      return { notification: toDto(created), created: true };
    } catch (err) {
      // Handle concurrent unique constraint on dedupeKey gracefully
      const code = (err as { code?: string })?.code;
      if (code === 'P2002') {
        const retry = await this.prisma.notification.findUnique({
          where: { dedupeKey: input.dedupeKey },
        });
        if (retry) return { notification: toDto(retry), created: false };
      }
      throw err;
    }
  }

  public async listForUser(
    userId: string,
    page: number,
    limit: number,
    unreadOnly?: boolean,
  ): Promise<{ items: NotificationDto[]; total: number }> {
    const where = { userId, ...(unreadOnly ? { readAt: null } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { sequence: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return { items: rows.map(toDto), total };
  }

  public async listSinceSequence(
    userId: string,
    sinceSeq: bigint,
    limit: number,
  ): Promise<NotificationDto[]> {
    const rows = await this.prisma.notification.findMany({
      where: { userId, sequence: { gt: sinceSeq } },
      orderBy: { sequence: 'asc' },
      take: limit,
    });
    return rows.map(toDto);
  }

  public async findByIdForUser(id: string, userId: string): Promise<NotificationDto | null> {
    const row = await this.prisma.notification.findFirst({ where: { id, userId } });
    return row ? toDto(row) : null;
  }

  public async markRead(id: string, userId: string): Promise<NotificationDto | null> {
    const existing = await this.prisma.notification.findFirst({ where: { id, userId } });
    if (!existing) return null;
    const updated = await this.prisma.notification.update({
      where: { id: existing.id },
      data: { readAt: existing.readAt ?? new Date(), status: NotificationStatus.READ },
    });
    return toDto(updated);
  }

  public async markAllRead(userId: string): Promise<number> {
    const res = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date(), status: NotificationStatus.READ },
    });
    return res.count;
  }

  public async unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { userId, readAt: null, deliveryStatus: { not: NotificationDeliveryStatus.CANCELLED } },
    });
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
    const existing = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!existing) return null;
    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: {
        status: existing.readAt ? NotificationStatus.READ : patch.status,
        deliveryStatus: patch.deliveryStatus,
        ...(patch.providerMessageId !== undefined ? { providerMessageId: patch.providerMessageId } : {}),
        ...(patch.errorMessage !== undefined ? { errorMessage: patch.errorMessage } : {}),
        ...(patch.attemptCount !== undefined ? { attemptCount: patch.attemptCount } : {}),
        ...(patch.sentAt !== undefined ? { sentAt: patch.sentAt } : {}),
      },
    });
    return toDto(updated);
  }

  public async recordDeliveryAttempt(input: {
    notificationId: string;
    channel: NotificationChannel;
    status: NotificationDeliveryStatus;
    attemptNumber: number;
    providerMessageId?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    isUncertain?: boolean;
  }): Promise<NotificationDeliveryRecord> {
    const row = await this.prisma.notificationDelivery.create({
      data: {
        notificationId: input.notificationId,
        channel: input.channel,
        status: input.status,
        attemptNumber: input.attemptNumber,
        providerMessageId: input.providerMessageId ?? null,
        errorCode: input.errorCode ?? null,
        errorMessage: input.errorMessage ?? null,
        isUncertain: Boolean(input.isUncertain),
        completedAt: new Date(),
      },
    });
    return {
      id: row.id,
      notificationId: row.notificationId,
      channel: row.channel as NotificationChannel,
      status: row.status as NotificationDeliveryStatus,
      attemptNumber: row.attemptNumber,
      providerMessageId: row.providerMessageId,
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
      isUncertain: row.isUncertain,
      attemptedAt: row.attemptedAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    };
  }

  public async getPreferences(userId: string): Promise<NotificationPreferenceDto> {
    const row = await this.prisma.notificationPreference.upsert({
      where: { userId },
      update: {},
      create: { userId },
    });
    return toPrefsDto(row);
  }

  public async updatePreferences(
    userId: string,
    patch: UpdatePreferencesInput,
  ): Promise<NotificationPreferenceDto> {
    const currencies = patch.currencies?.map((c) => c.trim().toUpperCase()).filter(Boolean);
    const reminderOffsetsMinutes = patch.reminderOffsetsMinutes
      ? Array.from(new Set(patch.reminderOffsetsMinutes)).sort((a, b) => b - a)
      : undefined;

    const row = await this.prisma.notificationPreference.upsert({
      where: { userId },
      update: {
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(currencies !== undefined ? { currencies } : {}),
        ...(patch.minimumImpact !== undefined ? { minimumImpact: patch.minimumImpact } : {}),
        ...(reminderOffsetsMinutes !== undefined ? { reminderOffsetsMinutes } : {}),
        ...(patch.timezone !== undefined ? { timezone: patch.timezone } : {}),
        ...(patch.quietHoursEnabled !== undefined ? { quietHoursEnabled: patch.quietHoursEnabled } : {}),
        ...(patch.quietHoursStart !== undefined ? { quietHoursStart: patch.quietHoursStart } : {}),
        ...(patch.quietHoursEnd !== undefined ? { quietHoursEnd: patch.quietHoursEnd } : {}),
        ...(patch.inAppEnabled !== undefined ? { inAppEnabled: patch.inAppEnabled } : {}),
        ...(patch.telegramEnabled !== undefined ? { telegramEnabled: patch.telegramEnabled } : {}),
        ...(patch.marketingOptIn !== undefined ? { marketingOptIn: patch.marketingOptIn } : {}),
      },
      create: {
        userId,
        enabled: patch.enabled ?? true,
        currencies: currencies ?? ['USD'],
        minimumImpact: patch.minimumImpact ?? EconomicImpact.HIGH,
        reminderOffsetsMinutes: reminderOffsetsMinutes ?? [60, 30, 15, 5, 0],
        timezone: patch.timezone ?? 'UTC',
        quietHoursEnabled: patch.quietHoursEnabled ?? false,
        quietHoursStart: patch.quietHoursStart ?? null,
        quietHoursEnd: patch.quietHoursEnd ?? null,
        inAppEnabled: patch.inAppEnabled ?? true,
        telegramEnabled: patch.telegramEnabled ?? false,
        marketingOptIn: patch.marketingOptIn ?? false,
      },
    });
    return toPrefsDto(row);
  }

  public async listUsersWithEnabledPreferences(): Promise<Array<{ userId: string; prefs: NotificationPreferenceDto }>> {
    const rows = await this.prisma.notificationPreference.findMany({ where: { enabled: true } });
    return rows.map((r) => ({ userId: r.userId, prefs: toPrefsDto(r) }));
  }

  public async cancelPendingByDedupePrefix(prefix: string): Promise<number> {
    const res = await this.prisma.notification.updateMany({
      where: {
        dedupeKey: { startsWith: prefix },
        deliveryStatus: NotificationDeliveryStatus.PENDING,
      },
      data: {
        deliveryStatus: NotificationDeliveryStatus.CANCELLED,
        status: NotificationStatus.CANCELLED,
      },
    });
    return res.count;
  }
}
