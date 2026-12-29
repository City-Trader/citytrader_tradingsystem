import {
  ErrorCode,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationDto,
  NotificationPreferenceDto,
  NotificationStatus,
  NotificationType,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import {
  CreateNotificationInput,
  NOTIFICATIONS_REPOSITORY,
  NotificationsRepository,
  UpdatePreferencesInput,
} from './notifications-repository.interface';

export const NOTIFICATIONS_EVENTS_CHANNEL = 'notifications:events';

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(NOTIFICATIONS_REPOSITORY) private readonly repo: NotificationsRepository,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public async createAndBroadcast(
    input: CreateNotificationInput,
  ): Promise<{ notification: NotificationDto; created: boolean }> {
    const isImmediateInApp = input.channel === NotificationChannel.IN_APP;
    const { notification, created } = await this.repo.createIfAbsent({
      ...input,
      status: isImmediateInApp ? NotificationStatus.SENT : input.status ?? NotificationStatus.PENDING,
      deliveryStatus: isImmediateInApp
        ? NotificationDeliveryStatus.SENT
        : input.deliveryStatus ?? NotificationDeliveryStatus.PENDING,
    });

    if (created) {
      if (isImmediateInApp) {
        await this.repo.updateDeliveryState(notification.id, {
          status: NotificationStatus.SENT,
          deliveryStatus: NotificationDeliveryStatus.SENT,
          attemptCount: 1,
          sentAt: new Date(),
        });
        await this.repo.recordDeliveryAttempt({
          notificationId: notification.id,
          channel: NotificationChannel.IN_APP,
          status: NotificationDeliveryStatus.SENT,
          attemptNumber: 1,
        });
      }
      const unreadCount = await this.repo.unreadCount(input.userId);
      await this.publishEvent({
        kind: 'created',
        userId: input.userId,
        notification,
        unreadCount,
      });
    }
    return { notification, created };
  }

  public async listForUser(
    userId: string,
    page: number,
    limit: number,
    unreadOnly?: boolean,
  ): Promise<{ items: NotificationDto[]; total: number }> {
    return this.repo.listForUser(userId, page, limit, unreadOnly);
  }

  public async listSinceSequence(
    userId: string,
    sinceSeq: bigint,
    limit = 50,
  ): Promise<NotificationDto[]> {
    const bounded = Math.min(Math.max(limit, 1), 100);
    return this.repo.listSinceSequence(userId, sinceSeq, bounded);
  }

  public async unreadCount(userId: string): Promise<number> {
    return this.repo.unreadCount(userId);
  }

  public async markRead(id: string, userId: string): Promise<NotificationDto> {
    const updated = await this.repo.markRead(id, userId);
    if (!updated) {
      throw new AppException(
        ErrorCode.NOTIFICATION_NOT_FOUND,
        'Notification not found.',
        HttpStatus.NOT_FOUND,
      );
    }
    const unreadCount = await this.repo.unreadCount(userId);
    await this.publishEvent({ kind: 'updated', userId, notification: updated, unreadCount });
    return updated;
  }

  public async markAllRead(userId: string): Promise<{ updatedCount: number; unreadCount: number }> {
    const updatedCount = await this.repo.markAllRead(userId);
    const unreadCount = await this.repo.unreadCount(userId);
    await this.publishEvent({ kind: 'unread-count', userId, unreadCount });
    return { updatedCount, unreadCount };
  }

  public async getPreferences(userId: string): Promise<NotificationPreferenceDto> {
    return this.repo.getPreferences(userId);
  }

  public async updatePreferences(
    userId: string,
    patch: UpdatePreferencesInput,
  ): Promise<NotificationPreferenceDto> {
    return this.repo.updatePreferences(userId, patch);
  }

  public async listUsersWithEnabledPreferences(): Promise<Array<{ userId: string; prefs: NotificationPreferenceDto }>> {
    return this.repo.listUsersWithEnabledPreferences();
  }

  public async cancelPendingByDedupePrefix(prefix: string): Promise<number> {
    return this.repo.cancelPendingByDedupePrefix(prefix);
  }

  public async recordExternalDeliveryResult(
    userId: string,
    notificationId: string,
    result: {
      channel: NotificationChannel;
      attemptNumber: number;
      status: NotificationDeliveryStatus;
      providerMessageId?: string | null;
      errorCode?: string | null;
      errorMessage?: string | null;
      isUncertain?: boolean;
    },
  ): Promise<void> {
    await this.repo.recordDeliveryAttempt({
      notificationId,
      channel: result.channel,
      status: result.status,
      attemptNumber: result.attemptNumber,
      providerMessageId: result.providerMessageId,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      isUncertain: result.isUncertain,
    });
    const updated = await this.repo.updateDeliveryState(notificationId, {
      status:
        result.status === NotificationDeliveryStatus.SENT
          ? NotificationStatus.SENT
          : result.status === NotificationDeliveryStatus.UNKNOWN
            ? NotificationStatus.UNKNOWN
            : NotificationStatus.FAILED,
      deliveryStatus: result.status,
      providerMessageId: result.providerMessageId,
      errorMessage: result.errorMessage,
      attemptCount: result.attemptNumber,
      sentAt: result.status === NotificationDeliveryStatus.SENT ? new Date() : undefined,
    });
    if (updated) {
      const unreadCount = await this.repo.unreadCount(userId);
      await this.publishEvent({ kind: 'updated', userId, notification: updated, unreadCount });
    }
  }

  public async notifyMembershipUpdated(
    userId: string,
    title: string,
    body: string,
    payload: Record<string, unknown>,
    dedupeKey: string,
  ): Promise<void> {
    await this.createAndBroadcast({
      userId,
      channel: NotificationChannel.IN_APP,
      category: NotificationCategory.MEMBERSHIP,
      type: NotificationType.MEMBERSHIP,
      title,
      body,
      payload,
      dedupeKey,
    });
    await this.publishEvent({ kind: 'membership', userId, payload });
  }

  public async publishEvent(event: Record<string, unknown>): Promise<void> {
    try {
      await this.bus.publish(NOTIFICATIONS_EVENTS_CHANNEL, JSON.stringify(event));
    } catch {
      // Best-effort realtime fan-out; durable DB rows remain authoritative on reconnect/sync.
    }
  }
}
