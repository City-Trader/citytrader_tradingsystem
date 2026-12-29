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

export const NOTIFICATIONS_REPOSITORY = Symbol('NOTIFICATIONS_REPOSITORY');

export interface CreateNotificationInput {
  userId: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  type: NotificationType;
  title: string;
  body: string;
  payload?: Record<string, unknown> | null;
  dedupeKey: string;
  deliveryStatus?: NotificationDeliveryStatus;
  status?: NotificationStatus;
}

export interface NotificationDeliveryRecord {
  id: string;
  notificationId: string;
  channel: NotificationChannel;
  status: NotificationDeliveryStatus;
  attemptNumber: number;
  providerMessageId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  isUncertain: boolean;
  attemptedAt: string;
  completedAt: string | null;
}

export interface UpdatePreferencesInput {
  enabled?: boolean;
  currencies?: string[];
  minimumImpact?: EconomicImpact;
  reminderOffsetsMinutes?: number[];
  timezone?: string;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string | null;
  quietHoursEnd?: string | null;
  inAppEnabled?: boolean;
  telegramEnabled?: boolean;
  marketingOptIn?: boolean;
}

export interface NotificationsRepository {
  createIfAbsent(input: CreateNotificationInput): Promise<{ notification: NotificationDto; created: boolean }>;
  listForUser(userId: string, page: number, limit: number, unreadOnly?: boolean): Promise<{ items: NotificationDto[]; total: number }>;
  listSinceSequence(userId: string, sinceSeq: bigint, limit: number): Promise<NotificationDto[]>;
  findByIdForUser(id: string, userId: string): Promise<NotificationDto | null>;
  markRead(id: string, userId: string): Promise<NotificationDto | null>;
  markAllRead(userId: string): Promise<number>;
  unreadCount(userId: string): Promise<number>;
  updateDeliveryState(
    notificationId: string,
    patch: {
      status: NotificationStatus;
      deliveryStatus: NotificationDeliveryStatus;
      providerMessageId?: string | null;
      errorMessage?: string | null;
      attemptCount?: number;
      sentAt?: Date | null;
    },
  ): Promise<NotificationDto | null>;
  recordDeliveryAttempt(input: {
    notificationId: string;
    channel: NotificationChannel;
    status: NotificationDeliveryStatus;
    attemptNumber: number;
    providerMessageId?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    isUncertain?: boolean;
  }): Promise<NotificationDeliveryRecord>;
  getPreferences(userId: string): Promise<NotificationPreferenceDto>;
  updatePreferences(userId: string, patch: UpdatePreferencesInput): Promise<NotificationPreferenceDto>;
  listUsersWithEnabledPreferences(): Promise<Array<{ userId: string; prefs: NotificationPreferenceDto }>>;
  cancelPendingByDedupePrefix(prefix: string): Promise<number>;
}
