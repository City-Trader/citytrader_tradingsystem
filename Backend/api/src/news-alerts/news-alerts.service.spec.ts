import {
  EconomicEventStatus,
  EconomicImpact,
  NotificationChannel,
  NotificationPreferenceDto,
  NotificationType,
} from '@bui-help/shared-types';
import {
  buildNewsDedupeKey,
  isWithinQuietHours,
  offsetToNotificationType,
} from './news-alerts.service';

describe('News alerts quiet hours, offsets & deduplication', () => {
  const basePrefs: NotificationPreferenceDto = {
    enabled: true,
    currencies: ['USD'],
    minimumImpact: EconomicImpact.HIGH,
    reminderOffsetsMinutes: [60, 30, 15, 5, 0],
    timezone: 'UTC',
    quietHoursEnabled: true,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
    inAppEnabled: true,
    telegramEnabled: false,
    marketingOptIn: false,
    updatedAt: new Date().toISOString(),
  };

  it('handles overnight wrap-around quiet hours in user timezone', () => {
    expect(isWithinQuietHours(new Date('2026-12-29T23:15:00Z'), basePrefs)).toBe(true);
    expect(isWithinQuietHours(new Date('2026-12-30T06:59:00Z'), basePrefs)).toBe(true);
    expect(isWithinQuietHours(new Date('2026-12-30T07:00:00Z'), basePrefs)).toBe(false);
    expect(isWithinQuietHours(new Date('2026-12-30T14:00:00Z'), basePrefs)).toBe(false);

    // Same instant in Asia/Phnom_Penh (UTC+7): 16:00Z = 23:00 local -> inside quiet hours!
    expect(
      isWithinQuietHours(new Date('2026-12-29T16:00:00Z'), {
        ...basePrefs,
        timezone: 'Asia/Phnom_Penh',
      }),
    ).toBe(true);
  });

  it('maps reminder offsets and composes deterministic deduplication identity', () => {
    expect(offsetToNotificationType(60)).toBe(NotificationType.NEWS_ALERT_60M);
    expect(offsetToNotificationType(30)).toBe(NotificationType.NEWS_ALERT_30M);
    expect(offsetToNotificationType(15)).toBe(NotificationType.NEWS_ALERT_15M);
    expect(offsetToNotificationType(5)).toBe(NotificationType.NEWS_ALERT_5M);
    expect(offsetToNotificationType(0)).toBe(NotificationType.NEWS_RELEASE);

    const k1 = buildNewsDedupeKey('u1', 'e1', 'default', 1, 30, NotificationChannel.IN_APP);
    const k2 = buildNewsDedupeKey('u1', 'e1', 'default', 2, 30, NotificationChannel.IN_APP);
    expect(k1).not.toBe(k2);
    expect(k1).toContain(`news:e1:v1:`);
    expect(EconomicEventStatus.POSTPONED).toBe('POSTPONED');
  });
});
