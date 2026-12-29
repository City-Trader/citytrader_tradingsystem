import {
  EconomicEventDto,
  EconomicEventStatus,
  EconomicImpact,
  NotificationCategory,
  NotificationChannel,
  NotificationPreferenceDto,
  NotificationType,
} from '@bui-help/shared-types';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { CALENDAR_EVENTS_CHANNEL } from '../economic-calendar/economic-calendar.service';
import { UpsertCalendarEventResult } from '../economic-calendar/calendar-repository.interface';
import { QueuesService } from '../jobs/queues.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';

const IMPACT_RANK: Record<EconomicImpact, number> = {
  [EconomicImpact.UNKNOWN]: 0,
  [EconomicImpact.LOW]: 1,
  [EconomicImpact.MEDIUM]: 2,
  [EconomicImpact.HIGH]: 3,
};

/**
 * Pure helper evaluating whether an instant falls within a user's quiet-hours window
 * (supports wrap-around overnight windows such as 22:00 -> 07:00 in user's IANA timezone).
 */
export function isWithinQuietHours(at: Date, prefs: NotificationPreferenceDto): boolean {
  if (!prefs.quietHoursEnabled || !prefs.quietHoursStart || !prefs.quietHoursEnd) {
    return false;
  }
  const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };
  let curMin = at.getUTCHours() * 60 + at.getUTCMinutes();
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: prefs.timezone || 'UTC',
    });
    const parts = fmt.format(at).split(':');
    curMin = (Number(parts[0]) % 24) * 60 + Number(parts[1]);
  } catch {
    // Fallback to UTC if timezone invalid
  }
  const start = toMinutes(prefs.quietHoursStart);
  const end = toMinutes(prefs.quietHoursEnd);
  if (start === end) return false;
  if (start < end) return curMin >= start && curMin < end;
  // Overnight wrap (e.g., 22:00 -> 06:00)
  return curMin >= start || curMin < end;
}

export function offsetToNotificationType(offsetMinutes: number): NotificationType {
  if (offsetMinutes === 60) return NotificationType.NEWS_ALERT_60M;
  if (offsetMinutes === 30) return NotificationType.NEWS_ALERT_30M;
  if (offsetMinutes === 15) return NotificationType.NEWS_ALERT_15M;
  if (offsetMinutes === 5) return NotificationType.NEWS_ALERT_5M;
  return NotificationType.NEWS_RELEASE;
}

export function buildNewsDedupeKey(
  userId: string,
  eventId: string,
  ruleId: string,
  eventVersion: number,
  offsetMinutes: number | 'REVISION',
  channel: NotificationChannel,
): string {
  return `news:${eventId}:v${eventVersion}:u:${userId}:r:${ruleId}:o:${offsetMinutes}:${channel}`;
}

@Injectable()
export class NewsAlertsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NewsAlertsService.name);
  private readonly busHandler: EventHandler = (_ch, raw) => {
    try {
      const parsed = JSON.parse(raw) as UpsertCalendarEventResult;
      if (parsed?.event) {
        void this.handleCalendarChange(parsed);
      }
    } catch {
      // Ignore malformed calendar event
    }
  };

  constructor(
    private readonly notifications: NotificationsService,
    private readonly queues: QueuesService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.bus.subscribe(CALENDAR_EVENTS_CHANNEL, this.busHandler);
    this.queues.registerProcessor('news-alerts', async (payload) => {
      const userId = String(payload.userId ?? '');
      if (!userId) return;
      const offsetMinutes = Number(payload.offsetMinutes ?? 0);
      const isRevision = payload.kind === 'REVISION';
      const event = payload.event as EconomicEventDto | undefined;
      if (!event) return;
      await this.notifications.createAndBroadcast({
        userId,
        channel: NotificationChannel.IN_APP,
        category: NotificationCategory.ECONOMIC_NEWS,
        type: isRevision
          ? NotificationType.NEWS_ALERT_REVISION
          : offsetToNotificationType(offsetMinutes),
        title: String(payload.title ?? event.title),
        body: String(payload.body ?? 'Informational economic event alert.'),
        payload: {
          eventId: event.id,
          eventVersion: event.version,
          currency: event.currency,
          impact: event.impact,
          status: event.status,
          actual: event.actual,
          forecast: event.forecast,
          previous: event.previous,
          isSimulated: event.isSimulated,
          disclaimer: 'Informational alert only — not a trading signal or volatility guarantee.',
        },
        dedupeKey: String(payload.dedupeKey),
      });
    });
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(CALENDAR_EVENTS_CHANNEL, this.busHandler);
  }

  public matchesPreferences(event: EconomicEventDto, prefs: NotificationPreferenceDto): boolean {
    if (!prefs.enabled) return false;
    const minRank = IMPACT_RANK[prefs.minimumImpact] ?? IMPACT_RANK[EconomicImpact.HIGH];
    if ((IMPACT_RANK[event.impact] ?? 0) < minRank) return false;
    if (
      prefs.currencies.length > 0 &&
      !prefs.currencies.map((c) => c.toUpperCase()).includes(event.currency.toUpperCase())
    ) {
      return false;
    }
    return true;
  }

  public async handleCalendarChange(change: UpsertCalendarEventResult): Promise<{ scheduled: number; cancelled: number }> {
    const event = change.event;
    let cancelled = 0;

    // Cancel obsolete pending jobs & notifications when event is postponed, cancelled, or revised
    if (change.versionChanged || event.status === EconomicEventStatus.CANCELLED || event.status === EconomicEventStatus.POSTPONED) {
      for (let v = 1; v < event.version; v += 1) {
        cancelled += await this.queues.cancelJobsByPrefix('news-alerts', `news:${event.id}:v${v}:`);
        cancelled += await this.notifications.cancelPendingByDedupePrefix(`news:${event.id}:v${v}:`);
      }
      if (event.status === EconomicEventStatus.CANCELLED || event.status === EconomicEventStatus.POSTPONED) {
        await this.queues.cancelJobsByPrefix('news-alerts', `news:${event.id}:v${event.version}:`);
        return { scheduled: 0, cancelled };
      }
    }

    const users = await this.notifications.listUsersWithEnabledPreferences();
    let scheduled = 0;
    const eventTimeMs = new Date(event.scheduledAt).getTime();

    for (const { userId, prefs } of users) {
      if (!this.matchesPreferences(event, prefs) || !prefs.inAppEnabled) continue;

      if (change.actualConfirmed && event.actual !== null) {
        const dedupeKey = buildNewsDedupeKey(userId, event.id, 'default', event.version, 'REVISION', NotificationChannel.IN_APP);
        if (!isWithinQuietHours(new Date(), prefs)) {
          await this.notifications.createAndBroadcast({
            userId,
            channel: NotificationChannel.IN_APP,
            category: NotificationCategory.ECONOMIC_NEWS,
            type: NotificationType.NEWS_RELEASE,
            title: `${event.currency} Release Confirmed: ${event.title}`,
            body: `Confirmed actual: ${event.actual}${event.forecast ? ` (forecast ${event.forecast})` : ''}. Informational only.`,
            payload: {
              eventId: event.id,
              eventVersion: event.version,
              actual: event.actual,
              forecast: event.forecast,
              previous: event.previous,
              isSimulated: event.isSimulated,
            },
            dedupeKey,
          });
          await this.notifications.publishEvent({
            kind: 'news-released',
            userId,
            event,
          });
          scheduled += 1;
        }
        continue;
      }

      if (event.status === EconomicEventStatus.SCHEDULED || event.status === EconomicEventStatus.RESCHEDULED) {
        for (const offset of prefs.reminderOffsetsMinutes) {
          const triggerAtMs = eventTimeMs - offset * 60_000;
          const delayMs = triggerAtMs - Date.now();
          if (delayMs < -60_000) continue; // Already passed
          const triggerDate = new Date(Math.max(Date.now(), triggerAtMs));
          if (isWithinQuietHours(triggerDate, prefs)) continue;

          const dedupeKey = buildNewsDedupeKey(
            userId,
            event.id,
            'default',
            event.version,
            offset,
            NotificationChannel.IN_APP,
          );
          // Release-time alert NEVER claims actual figures are available unless confirmed
          const body =
            offset === 0
              ? `Scheduled release time reached for ${event.title}. Awaiting confirmed actual figures. Potential volatility warning only.`
              : `${event.title} (${event.currency}, ${event.impact}) scheduled in ${offset} minute(s). Informational risk warning only.`;

          await this.queues.enqueue(
            'news-alerts',
            'deliver-news-alert',
            {
              userId,
              event,
              offsetMinutes: offset,
              title: offset === 0 ? `${event.currency} Scheduled Release: ${event.title}` : `${event.currency} News in ${offset}m: ${event.title}`,
              body,
              dedupeKey,
            },
            {
              jobId: dedupeKey,
              delayMs: Math.max(0, delayMs),
            },
          );
          scheduled += 1;
        }
      }
    }

    this.logger.debug({ eventId: event.id, version: event.version, scheduled, cancelled }, 'Reconciled news alerts.');
    return { scheduled, cancelled };
  }
}
