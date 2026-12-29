import {
  EconomicCalendarProviderType,
  EconomicEventDto,
  EconomicEventStatus,
  EconomicImpact,
  NotificationChannel,
  NotificationPreferenceDto,
  NotificationType,
} from '@bui-help/shared-types';
import {
  buildNewsDedupeKey,
  isWithinQuietHours,
  NewsAlertsService,
  offsetToNotificationType,
} from './news-alerts.service';
import { MemoryNewsAlertRuleRepository } from './memory-news-alert-rule.repository';
import { NewsAlertRuleDto } from './news-alert-rule-repository.interface';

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
    expect(offsetToNotificationType(1440)).toBe(NotificationType.NEWS_ALERT_60M);
    expect(offsetToNotificationType(120)).toBe(NotificationType.NEWS_ALERT_60M);
    expect(offsetToNotificationType(60)).toBe(NotificationType.NEWS_ALERT_60M);
    expect(offsetToNotificationType(30)).toBe(NotificationType.NEWS_ALERT_30M);
    expect(offsetToNotificationType(15)).toBe(NotificationType.NEWS_ALERT_15M);
    expect(offsetToNotificationType(5)).toBe(NotificationType.NEWS_ALERT_5M);
    expect(offsetToNotificationType(0)).toBe(NotificationType.NEWS_RELEASE);

    const k1 = buildNewsDedupeKey('u1', 'e1', 'default', 1, 30, NotificationChannel.IN_APP);
    const k2 = buildNewsDedupeKey('u1', 'e1', 'default', 2, 30, NotificationChannel.IN_APP);
    const kRule = buildNewsDedupeKey('u1', 'e1', 'rule-abc', 1, 30, NotificationChannel.IN_APP);
    expect(k1).not.toBe(k2);
    expect(k1).toContain(`news:e1:v1:`);
    expect(kRule).toContain(':r:rule-abc:');
    expect(EconomicEventStatus.POSTPONED).toBe('POSTPONED');
  });

  it('filters economic events accurately against NewsAlertRule currency, category, impact, and enabled state', () => {
    const svc = Object.create(NewsAlertsService.prototype) as NewsAlertsService;
    const baseEvent: EconomicEventDto = {
      id: 'ev-1',
      provider: EconomicCalendarProviderType.MOCK,
      externalId: 'ext-1',
      title: 'US CPI',
      country: 'United States',
      currency: 'USD',
      category: 'INFLATION',
      impact: EconomicImpact.HIGH,
      status: EconomicEventStatus.SCHEDULED,
      version: 1,
      scheduledAt: new Date(Date.now() + 3600_000).toISOString(),
      actual: null,
      forecast: '2.6%',
      previous: '2.5%',
      revisedPrevious: null,
      unit: '%',
      sourceUrl: null,
      sourceTimezone: 'UTC',
      isSimulated: true,
      lastSyncedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const baseRule: NewsAlertRuleDto = {
      id: 'rule-1',
      userId: 'user-1',
      name: 'USD Inflation High',
      currencies: ['USD'],
      categories: ['INFLATION'],
      minimumImpact: EconomicImpact.HIGH,
      reminderOffsetsMinutes: [60, 15],
      channels: ['IN_APP'],
      isEnabled: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    expect(svc.matchesRule(baseEvent, baseRule)).toBe(true);
    expect(svc.matchesRule(baseEvent, { ...baseRule, isEnabled: false })).toBe(false);
    expect(svc.matchesRule({ ...baseEvent, currency: 'EUR' }, baseRule)).toBe(false);
    expect(svc.matchesRule({ ...baseEvent, category: 'EMPLOYMENT' }, baseRule)).toBe(false);
    expect(svc.matchesRule({ ...baseEvent, impact: EconomicImpact.MEDIUM }, baseRule)).toBe(false);
    expect(svc.matchesRule(baseEvent, { ...baseRule, categories: [] })).toBe(true);
  });

  it('atomically enforces per-user NewsAlertRule cap under concurrent creation', async () => {
    const repo = new MemoryNewsAlertRuleRepository();
    const attempts = Array.from({ length: 8 }, (_, idx) =>
      repo.createIfUnderLimit(
        {
          userId: 'user-cap',
          name: `Concurrent Rule ${idx + 1}`,
          currencies: ['USD'],
          categories: [],
          minimumImpact: EconomicImpact.HIGH,
          reminderOffsetsMinutes: [30],
          channels: ['IN_APP'],
          isEnabled: true,
        },
        3,
      ),
    );
    const results = await Promise.all(attempts);
    const created = results.filter((r) => r !== null);
    const rejected = results.filter((r) => r === null);
    expect(created).toHaveLength(3);
    expect(rejected).toHaveLength(5);
    expect(await repo.countByUser('user-cap')).toBe(3);
  });
});
