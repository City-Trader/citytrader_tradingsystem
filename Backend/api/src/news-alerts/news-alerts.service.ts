import {
  AuditOutcome,
  EconomicEventDto,
  EconomicEventStatus,
  EconomicImpact,
  ErrorCode,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationPreferenceDto,
  NotificationType,
} from '@bui-help/shared-types';
import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { CALENDAR_EVENTS_CHANNEL, EconomicCalendarService } from '../economic-calendar/economic-calendar.service';
import { UpsertCalendarEventResult } from '../economic-calendar/calendar-repository.interface';
import { QueuesService } from '../jobs/queues.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';
import { TELEGRAM_PROVIDER, TelegramProvider } from '../telegram/telegram-providers';
import { TELEGRAM_REPOSITORY, TelegramRepository } from '../telegram/telegram-repository.interface';
import { CreateNewsAlertRuleDto, UpdateNewsAlertRuleDto } from './dto/news-alert-rule.dto';
import {
  NEWS_ALERT_RULE_REPOSITORY,
  NewsAlertRuleDto,
  NewsAlertRuleRepository,
} from './news-alert-rule-repository.interface';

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
  if (offsetMinutes >= 60) return NotificationType.NEWS_ALERT_60M;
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

export interface RuleActorContext {
  roles: string[];
  requestId: string;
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
    @Inject(NEWS_ALERT_RULE_REPOSITORY) private readonly rulesRepo: NewsAlertRuleRepository,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly calendar: EconomicCalendarService,
    @Optional() @Inject(TELEGRAM_REPOSITORY) private readonly telegramRepo?: TelegramRepository,
    @Optional() @Inject(TELEGRAM_PROVIDER) private readonly telegramProvider?: TelegramProvider,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.bus.subscribe(CALENDAR_EVENTS_CHANNEL, this.busHandler);
    this.queues.registerProcessor('news-alerts', async (payload) => {
      const userId = String(payload.userId ?? '');
      if (!userId) return;
      const offsetMinutes = Number(payload.offsetMinutes ?? 0);
      const isRevision = payload.kind === 'REVISION';
      const channel =
        payload.channel === NotificationChannel.TELEGRAM
          ? NotificationChannel.TELEGRAM
          : NotificationChannel.IN_APP;
      const event = payload.event as EconomicEventDto | undefined;
      if (!event) return;

      const title = String(payload.title ?? event.title);
      const body = String(payload.body ?? 'Informational economic event alert.');
      const dedupeKey = String(payload.dedupeKey);
      const notifPayload = {
        eventId: event.id,
        eventVersion: event.version,
        ruleId: typeof payload.ruleId === 'string' ? payload.ruleId : 'default',
        offsetMinutes,
        currency: event.currency,
        category: event.category,
        impact: event.impact,
        status: event.status,
        actual: event.actual,
        forecast: event.forecast,
        previous: event.previous,
        isSimulated: event.isSimulated,
        disclaimer: 'Informational alert only — not a trading signal or volatility guarantee.',
      };

      if (channel === NotificationChannel.TELEGRAM) {
        if (!this.config.telegramEnabled || !this.telegramRepo || !this.telegramProvider?.isConfigured) {
          this.logger.debug(
            { userId, eventId: event.id, dedupeKey },
            'Skipping TELEGRAM news alert because Telegram delivery is disabled or unconfigured.',
          );
          return;
        }
        const linked = await this.telegramRepo.getByUserId(userId);
        if (!linked?.isActive || !linked.chatId) {
          this.logger.debug(
            { userId, eventId: event.id, dedupeKey },
            'Skipping TELEGRAM news alert because user has no active linked Telegram chat.',
          );
          return;
        }
        const { notification, created } = await this.notifications.createAndBroadcast({
          userId,
          channel: NotificationChannel.TELEGRAM,
          category: NotificationCategory.ECONOMIC_NEWS,
          type: isRevision
            ? NotificationType.NEWS_ALERT_REVISION
            : offsetToNotificationType(offsetMinutes),
          title,
          body,
          payload: notifPayload,
          dedupeKey,
        });
        if (!created) return;
        const sendRes = await this.telegramProvider.sendMessage(linked.chatId, `${title}\n${body}`);
        await this.notifications.recordExternalDeliveryResult(userId, notification.id, {
          channel: NotificationChannel.TELEGRAM,
          attemptNumber: 1,
          status: sendRes.ok
            ? NotificationDeliveryStatus.SENT
            : sendRes.isUncertain
              ? NotificationDeliveryStatus.UNKNOWN
              : NotificationDeliveryStatus.FAILED,
          providerMessageId: sendRes.messageId ?? null,
          errorMessage: sendRes.error ?? null,
          isUncertain: sendRes.isUncertain,
        });
        return;
      }

      await this.notifications.createAndBroadcast({
        userId,
        channel: NotificationChannel.IN_APP,
        category: NotificationCategory.ECONOMIC_NEWS,
        type: isRevision
          ? NotificationType.NEWS_ALERT_REVISION
          : offsetToNotificationType(offsetMinutes),
        title,
        body,
        payload: notifPayload,
        dedupeKey,
      });
    });
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(CALENDAR_EVENTS_CHANNEL, this.busHandler);
  }

  // ---------------------------------------------------------------------------
  // User-Owned NewsAlertRule CRUD (Phase 7C)
  // ---------------------------------------------------------------------------

  public async listRules(userId: string): Promise<NewsAlertRuleDto[]> {
    return this.rulesRepo.listByUser(userId);
  }

  public async getRuleOrThrow(id: string, userId: string): Promise<NewsAlertRuleDto> {
    const found = await this.rulesRepo.findByIdForUser(id, userId);
    if (!found) {
      throw new AppException(
        ErrorCode.NOT_FOUND,
        'News alert rule not found.',
        HttpStatus.NOT_FOUND,
      );
    }
    return found;
  }

  public async createRule(
    userId: string,
    dto: CreateNewsAlertRuleDto,
    actor: RuleActorContext,
  ): Promise<NewsAlertRuleDto> {
    const created = await this.rulesRepo.createIfUnderLimit(
      {
        userId,
        name: dto.name.trim(),
        currencies: (dto.currencies ?? ['USD']).map((c) => c.trim().toUpperCase()),
        categories: (dto.categories ?? []).map((c) => c.trim().toUpperCase()),
        minimumImpact: dto.minimumImpact ?? EconomicImpact.HIGH,
        reminderOffsetsMinutes: [...(dto.reminderOffsetsMinutes ?? [60, 30, 15, 5, 0])].sort(
          (a, b) => b - a,
        ),
        channels: dto.channels ? [...dto.channels] : [NotificationChannel.IN_APP],
        isEnabled: dto.isEnabled ?? true,
      },
      this.config.newsAlertMaxRulesPerUser,
    );
    if (!created) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Maximum of ${this.config.newsAlertMaxRulesPerUser} news alert rules per user reached.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    if (created.isEnabled) {
      await this.scheduleRuleForUpcomingEvents(created);
    }

    await this.audit.log({
      actorUserId: userId,
      actorRole: actor.roles.join(','),
      action: 'NEWS_ALERT_RULE_CREATED',
      resourceType: 'NEWS_ALERT_RULE',
      resourceId: created.id,
      targetUserId: userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: actor.requestId,
      metadata: {
        name: created.name,
        minimumImpact: created.minimumImpact,
        currencies: created.currencies,
        channels: created.channels,
        isEnabled: created.isEnabled,
      },
    });
    return created;
  }

  public async updateRule(
    id: string,
    userId: string,
    dto: UpdateNewsAlertRuleDto,
    actor: RuleActorContext,
  ): Promise<NewsAlertRuleDto> {
    const patch = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.currencies !== undefined
        ? { currencies: dto.currencies.map((c) => c.trim().toUpperCase()) }
        : {}),
      ...(dto.categories !== undefined
        ? { categories: dto.categories.map((c) => c.trim().toUpperCase()) }
        : {}),
      ...(dto.minimumImpact !== undefined ? { minimumImpact: dto.minimumImpact } : {}),
      ...(dto.reminderOffsetsMinutes !== undefined
        ? { reminderOffsetsMinutes: [...dto.reminderOffsetsMinutes].sort((a, b) => b - a) }
        : {}),
      ...(dto.channels !== undefined ? { channels: [...dto.channels] } : {}),
      ...(dto.isEnabled !== undefined ? { isEnabled: dto.isEnabled } : {}),
    };

    const updated = await this.rulesRepo.updateForUser(id, userId, patch);
    if (!updated) {
      throw new AppException(
        ErrorCode.NOT_FOUND,
        'News alert rule not found.',
        HttpStatus.NOT_FOUND,
      );
    }

    const cancelled = await this.queues.cancelJobsMatching('news-alerts', `:r:${id}:`);
    let rescheduled = 0;
    if (updated.isEnabled) {
      rescheduled = await this.scheduleRuleForUpcomingEvents(updated);
    }

    await this.audit.log({
      actorUserId: userId,
      actorRole: actor.roles.join(','),
      action: 'NEWS_ALERT_RULE_UPDATED',
      resourceType: 'NEWS_ALERT_RULE',
      resourceId: id,
      targetUserId: userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: actor.requestId,
      metadata: { isEnabled: updated.isEnabled, cancelledJobs: cancelled, rescheduledJobs: rescheduled },
    });
    return updated;
  }

  public async deleteRule(
    id: string,
    userId: string,
    actor: RuleActorContext,
  ): Promise<{ deleted: true; cancelledJobs: number }> {
    const deleted = await this.rulesRepo.deleteForUser(id, userId);
    if (!deleted) {
      throw new AppException(
        ErrorCode.NOT_FOUND,
        'News alert rule not found.',
        HttpStatus.NOT_FOUND,
      );
    }
    const cancelledJobs = await this.queues.cancelJobsMatching('news-alerts', `:r:${id}:`);
    await this.audit.log({
      actorUserId: userId,
      actorRole: actor.roles.join(','),
      action: 'NEWS_ALERT_RULE_DELETED',
      resourceType: 'NEWS_ALERT_RULE',
      resourceId: id,
      targetUserId: userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId: actor.requestId,
      metadata: { cancelledJobs },
    });
    return { deleted: true, cancelledJobs };
  }

  // ---------------------------------------------------------------------------
  // Event Matching & Scheduling
  // ---------------------------------------------------------------------------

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

  public matchesRule(event: EconomicEventDto, rule: NewsAlertRuleDto): boolean {
    if (!rule.isEnabled) return false;
    const minRank = IMPACT_RANK[rule.minimumImpact] ?? IMPACT_RANK[EconomicImpact.HIGH];
    if ((IMPACT_RANK[event.impact] ?? 0) < minRank) return false;
    if (
      rule.currencies.length > 0 &&
      !rule.currencies.map((c) => c.toUpperCase()).includes(event.currency.toUpperCase())
    ) {
      return false;
    }
    if (
      rule.categories.length > 0 &&
      !rule.categories.map((c) => c.toUpperCase()).includes((event.category ?? '').toUpperCase())
    ) {
      return false;
    }
    return true;
  }

  private async scheduleRuleForUpcomingEvents(rule: NewsAlertRuleDto): Promise<number> {
    let scheduled = 0;
    try {
      const upcoming = await this.calendar.getUpcoming(50);
      const prefs = await this.notifications.getPreferences(rule.userId);
      for (const event of upcoming) {
        if (
          event.status === EconomicEventStatus.SCHEDULED ||
          event.status === EconomicEventStatus.RESCHEDULED
        ) {
          scheduled += await this.enqueueAlertsForRule(event, rule, prefs);
        }
      }
    } catch (err) {
      this.logger.warn(
        { ruleId: rule.id, err: err instanceof Error ? err.message : err },
        'Unable to schedule rule against upcoming calendar events.',
      );
    }
    return scheduled;
  }

  private async enqueueAlertsForRule(
    event: EconomicEventDto,
    rule: NewsAlertRuleDto,
    prefs: NotificationPreferenceDto | null,
  ): Promise<number> {
    if (!this.matchesRule(event, rule)) return 0;
    const eventTimeMs = new Date(event.scheduledAt).getTime();
    let count = 0;

    for (const offset of rule.reminderOffsetsMinutes) {
      const triggerAtMs = eventTimeMs - offset * 60_000;
      const delayMs = triggerAtMs - Date.now();
      if (delayMs < -60_000) continue;
      const triggerDate = new Date(Math.max(Date.now(), triggerAtMs));
      if (prefs && isWithinQuietHours(triggerDate, prefs)) continue;

      const title =
        offset === 0
          ? `${event.currency} Scheduled Release: ${event.title}`
          : `${event.currency} News in ${offset}m: ${event.title}`;
      const body =
        offset === 0
          ? `Scheduled release time reached for ${event.title}. Awaiting confirmed actual figures. Potential volatility warning only.`
          : `${event.title} (${event.currency}, ${event.impact}) scheduled in ${offset} minute(s). Informational risk warning only.`;

      for (const rawCh of rule.channels) {
        const channel =
          rawCh === NotificationChannel.TELEGRAM
            ? NotificationChannel.TELEGRAM
            : NotificationChannel.IN_APP;
        if (channel === NotificationChannel.TELEGRAM && !this.config.telegramEnabled) {
          // Fail-closed: never queue dead Telegram jobs when Telegram integration is disabled.
          continue;
        }
        const dedupeKey = buildNewsDedupeKey(
          rule.userId,
          event.id,
          rule.id,
          event.version,
          offset,
          channel,
        );
        await this.queues.enqueue(
          'news-alerts',
          'deliver-news-alert',
          {
            userId: rule.userId,
            ruleId: rule.id,
            channel,
            event,
            offsetMinutes: offset,
            title,
            body,
            dedupeKey,
          },
          {
            jobId: dedupeKey,
            delayMs: Math.max(0, delayMs),
          },
        );
        count += 1;
      }
    }
    return count;
  }

  public async handleCalendarChange(
    change: UpsertCalendarEventResult,
  ): Promise<{ scheduled: number; cancelled: number }> {
    const event = change.event;
    let cancelled = 0;

    // Cancel obsolete pending jobs & notifications when event is postponed, cancelled, or revised
    if (
      change.versionChanged ||
      event.status === EconomicEventStatus.CANCELLED ||
      event.status === EconomicEventStatus.POSTPONED
    ) {
      for (let v = 1; v < event.version; v += 1) {
        cancelled += await this.queues.cancelJobsByPrefix('news-alerts', `news:${event.id}:v${v}:`);
        cancelled += await this.notifications.cancelPendingByDedupePrefix(`news:${event.id}:v${v}:`);
      }
      if (
        event.status === EconomicEventStatus.CANCELLED ||
        event.status === EconomicEventStatus.POSTPONED
      ) {
        await this.queues.cancelJobsByPrefix('news-alerts', `news:${event.id}:v${event.version}:`);
        return { scheduled: 0, cancelled };
      }
    }

    const users = await this.notifications.listUsersWithEnabledPreferences();
    const prefsByUser = new Map<string, NotificationPreferenceDto>(
      users.map((u) => [u.userId, u.prefs]),
    );
    let scheduled = 0;
    const eventTimeMs = new Date(event.scheduledAt).getTime();

    // 1. Evaluate default NotificationPreference rows
    for (const { userId, prefs } of users) {
      if (!this.matchesPreferences(event, prefs) || !prefs.inAppEnabled) continue;

      if (change.actualConfirmed && event.actual !== null) {
        const dedupeKey = buildNewsDedupeKey(
          userId,
          event.id,
          'default',
          event.version,
          'REVISION',
          NotificationChannel.IN_APP,
        );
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

      if (
        event.status === EconomicEventStatus.SCHEDULED ||
        event.status === EconomicEventStatus.RESCHEDULED
      ) {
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
              ruleId: 'default',
              channel: NotificationChannel.IN_APP,
              event,
              offsetMinutes: offset,
              title:
                offset === 0
                  ? `${event.currency} Scheduled Release: ${event.title}`
                  : `${event.currency} News in ${offset}m: ${event.title}`,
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

    // 2. Evaluate custom user-owned NewsAlertRule rows (Phase 7C)
    const enabledRules = await this.rulesRepo.listAllEnabled();
    for (const rule of enabledRules) {
      if (!this.matchesRule(event, rule)) continue;
      const prefs = prefsByUser.get(rule.userId) ?? null;

      if (change.actualConfirmed && event.actual !== null) {
        if (prefs && isWithinQuietHours(new Date(), prefs)) continue;
        for (const rawCh of rule.channels) {
          const channel =
            rawCh === NotificationChannel.TELEGRAM
              ? NotificationChannel.TELEGRAM
              : NotificationChannel.IN_APP;
          if (channel === NotificationChannel.TELEGRAM && !this.config.telegramEnabled) continue;
          const dedupeKey = buildNewsDedupeKey(
            rule.userId,
            event.id,
            rule.id,
            event.version,
            'REVISION',
            channel,
          );
          if (channel === NotificationChannel.IN_APP) {
            await this.notifications.createAndBroadcast({
              userId: rule.userId,
              channel,
              category: NotificationCategory.ECONOMIC_NEWS,
              type: NotificationType.NEWS_RELEASE,
              title: `${event.currency} Release Confirmed: ${event.title}`,
              body: `Confirmed actual: ${event.actual}${event.forecast ? ` (forecast ${event.forecast})` : ''}. Informational only.`,
              payload: {
                eventId: event.id,
                eventVersion: event.version,
                ruleId: rule.id,
                actual: event.actual,
                forecast: event.forecast,
                previous: event.previous,
                isSimulated: event.isSimulated,
              },
              dedupeKey,
            });
          } else {
            await this.queues.enqueue(
              'news-alerts',
              'deliver-news-alert',
              {
                userId: rule.userId,
                ruleId: rule.id,
                channel,
                kind: 'REVISION',
                event,
                offsetMinutes: 0,
                title: `${event.currency} Release Confirmed: ${event.title}`,
                body: `Confirmed actual: ${event.actual}${event.forecast ? ` (forecast ${event.forecast})` : ''}. Informational only.`,
                dedupeKey,
              },
              { jobId: dedupeKey },
            );
          }
          scheduled += 1;
        }
        continue;
      }

      if (
        event.status === EconomicEventStatus.SCHEDULED ||
        event.status === EconomicEventStatus.RESCHEDULED
      ) {
        scheduled += await this.enqueueAlertsForRule(event, rule, prefs);
      }
    }

    this.logger.debug(
      { eventId: event.id, version: event.version, scheduled, cancelled },
      'Reconciled news alerts.',
    );
    return { scheduled, cancelled };
  }
}
