import {
  AuditOutcome,
  EconomicCalendarProviderType,
  EconomicCalendarStatusDto,
  EconomicEventDto,
  EconomicEventStatus,
  EconomicImpact,
  ErrorCode,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { QueuesService } from '../jobs/queues.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import {
  CALENDAR_REPOSITORY,
  CalendarQueryFilter,
  CalendarRepository,
  UpsertCalendarEventResult,
} from './calendar-repository.interface';
import {
  ManualImportCalendarProvider,
  MockEconomicCalendarProvider,
  RichEconomicCalendarProvider,
  TradingEconomicsCalendarProvider,
} from './providers/calendar-providers';

export const CALENDAR_EVENTS_CHANNEL = 'calendar:events';

@Injectable()
export class CalendarSyncService implements OnModuleInit {
  private readonly logger = new Logger(CalendarSyncService.name);
  private lastSuccessAt: string | null = null;
  private lastFailureAt: string | null = null;
  private lastErrorMessage: string | null = null;

  constructor(
    private readonly config: AppConfigService,
    @Inject(CALENDAR_REPOSITORY) private readonly repo: CalendarRepository,
    private readonly mockProvider: MockEconomicCalendarProvider,
    private readonly manualProvider: ManualImportCalendarProvider,
    private readonly teProvider: TradingEconomicsCalendarProvider,
    private readonly queues: QueuesService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    private readonly audit: AuditService,
  ) {}

  public async onModuleInit(): Promise<void> {
    this.queues.registerProcessor('calendar-sync', async (payload) => {
      const fromUtc = payload.fromUtc ? new Date(String(payload.fromUtc)) : new Date(Date.now() - 24 * 3600_000);
      const toUtc = payload.toUtc ? new Date(String(payload.toUtc)) : new Date(Date.now() + 7 * 24 * 3600_000);
      await this.syncRange(fromUtc, toUtc, 'scheduler');
    });

    if (this.config.economicCalendarProvider === 'MOCK') {
      const fromUtc = new Date(Date.now() - 24 * 3600_000);
      const toUtc = new Date(Date.now() + 7 * 24 * 3600_000);
      try {
        await this.syncRange(fromUtc, toUtc, 'startup-seed');
      } catch (err) {
        this.logger.warn(
          { err: err instanceof Error ? err.message : err },
          'Initial mock economic calendar sync skipped.',
        );
      }
    }
  }

  public getActiveProvider(): RichEconomicCalendarProvider {
    switch (this.config.economicCalendarProvider) {
      case EconomicCalendarProviderType.TRADING_ECONOMICS:
        return this.teProvider;
      case EconomicCalendarProviderType.MANUAL_IMPORT:
        return this.manualProvider;
      default:
        return this.mockProvider;
    }
  }

  public async syncRange(
    fromUtc: Date,
    toUtc: Date,
    correlationId = 'calendar-sync',
  ): Promise<{ provider: string; synced: number; updated: number; isSimulated: boolean }> {
    const spanDays = (toUtc.getTime() - fromUtc.getTime()) / 86_400_000;
    if (Number.isNaN(spanDays) || spanDays < 0 || spanDays > this.config.calendarMaxRangeDays) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Calendar sync date range must be between 0 and ${this.config.calendarMaxRangeDays} days.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const provider = this.getActiveProvider();
    try {
      const fetched = await provider.fetchRichEvents(fromUtc, toUtc);
      let updatedCount = 0;
      const changedEvents: UpsertCalendarEventResult[] = [];
      for (const item of fetched) {
        const res = await this.repo.upsertEvent(item);
        if (res.created || res.versionChanged) {
          updatedCount += 1;
          changedEvents.push(res);
        }
      }
      this.lastSuccessAt = new Date().toISOString();
      this.lastErrorMessage = null;

      for (const ch of changedEvents) {
        await this.bus.publish(CALENDAR_EVENTS_CHANNEL, JSON.stringify(ch));
      }

      await this.audit.log({
        actorUserId: null,
        actorRole: 'SYSTEM',
        action: 'CALENDAR_SYNC_COMPLETED',
        resourceType: 'ECONOMIC_CALENDAR',
        resourceId: provider.providerName,
        outcome: AuditOutcome.SUCCESS,
        correlationId,
        metadata: {
          provider: provider.providerName,
          fetchedCount: fetched.length,
          updatedCount,
          isSimulated: provider.isSimulated,
        },
      });
      return {
        provider: provider.providerName,
        synced: fetched.length,
        updated: updatedCount,
        isSimulated: provider.isSimulated,
      };
    } catch (err) {
      this.lastFailureAt = new Date().toISOString();
      this.lastErrorMessage = err instanceof Error ? err.message : 'Calendar sync failed.';
      await this.audit.log({
        actorUserId: null,
        actorRole: 'SYSTEM',
        action: 'CALENDAR_SYNC_FAILED',
        resourceType: 'ECONOMIC_CALENDAR',
        resourceId: provider.providerName,
        outcome: AuditOutcome.FAILURE,
        correlationId,
        metadata: { provider: provider.providerName, error: this.lastErrorMessage },
      });
      throw err;
    }
  }

  public async getStatus(): Promise<EconomicCalendarStatusDto> {
    const provider = this.getActiveProvider();
    const cachedEventCount = await this.repo.countAll();
    let healthState: EconomicCalendarStatusDto['healthState'] = 'HEALTHY';
    if (!provider.isConfigured) {
      healthState = 'NOT_CONFIGURED';
    } else if (this.lastFailureAt && (!this.lastSuccessAt || this.lastFailureAt > this.lastSuccessAt)) {
      healthState = cachedEventCount > 0 ? 'STALE' : 'DEGRADED';
    }

    return {
      provider: provider.providerType,
      isConfigured: provider.isConfigured,
      isSimulated: provider.isSimulated,
      healthState,
      lastSuccessAt: this.lastSuccessAt,
      lastFailureAt: this.lastFailureAt,
      lastErrorMessage: this.lastErrorMessage,
      cachedEventCount,
      highImpactCurrencies: this.config.calendarHighImpactCurrencies,
      disclaimer: provider.isSimulated
        ? 'SIMULATED MOCK economic calendar events for development and testing. Not real-world releases.'
        : 'Informational economic events only. Alerts do not predict market direction or authorize trades.',
    };
  }
}

@Injectable()
export class EconomicCalendarService {
  constructor(
    @Inject(CALENDAR_REPOSITORY) private readonly repo: CalendarRepository,
    private readonly sync: CalendarSyncService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    private readonly audit: AuditService,
  ) {}

  public async listEvents(filter: CalendarQueryFilter): Promise<{ items: EconomicEventDto[]; total: number }> {
    return this.repo.listEvents(filter);
  }

  public async getUpcoming(limit = 20, currency?: string, minImpact?: EconomicImpact): Promise<EconomicEventDto[]> {
    const now = new Date();
    const to = new Date(now.getTime() + 7 * 86_400_000);
    const { items } = await this.repo.listEvents({
      from: now,
      to,
      currency,
      page: 1,
      limit: Math.min(Math.max(limit, 1), 100),
    });
    if (!minImpact) return items;
    const rank: Record<EconomicImpact, number> = {
      [EconomicImpact.UNKNOWN]: 0,
      [EconomicImpact.LOW]: 1,
      [EconomicImpact.MEDIUM]: 2,
      [EconomicImpact.HIGH]: 3,
    };
    const threshold = rank[minImpact];
    return items.filter((e) => rank[e.impact] >= threshold);
  }

  public async getById(id: string): Promise<EconomicEventDto> {
    const found = await this.repo.findById(id);
    if (!found) {
      throw new AppException(
        ErrorCode.CALENDAR_EVENT_NOT_FOUND,
        'Economic event not found.',
        HttpStatus.NOT_FOUND,
      );
    }
    return found;
  }

  public async getStatus(): Promise<EconomicCalendarStatusDto> {
    return this.sync.getStatus();
  }

  public async adminManualUpsert(
    actor: AuthenticatedPrincipal,
    input: {
      externalEventId: string;
      name: string;
      country: string;
      currency: string;
      category: string;
      impact: EconomicImpact;
      status: EconomicEventStatus;
      scheduledAt: string;
      actual?: string | null;
      forecast?: string | null;
      previous?: string | null;
      revisedPrevious?: string | null;
      unit?: string | null;
      isSimulated?: boolean;
    },
    correlationId: string,
  ): Promise<UpsertCalendarEventResult> {
    const res = await this.repo.upsertEvent({
      provider: EconomicCalendarProviderType.MANUAL_IMPORT,
      externalEventId: input.externalEventId.trim(),
      name: input.name.trim(),
      country: input.country.trim(),
      currency: input.currency.trim().toUpperCase(),
      category: input.category.trim().toUpperCase(),
      impact: input.impact,
      status: input.status,
      scheduledAtUtc: new Date(input.scheduledAt).toISOString(),
      actual: input.actual ?? null,
      forecast: input.forecast ?? null,
      previous: input.previous ?? null,
      revisedPrevious: input.revisedPrevious ?? null,
      unit: input.unit ?? null,
      sourceUrl: null,
      sourceTimezone: 'UTC',
      isSimulated: Boolean(input.isSimulated),
      rawPayloadJson: { manualImportBy: actor.userId },
    });
    await this.bus.publish(CALENDAR_EVENTS_CHANNEL, JSON.stringify(res));
    await this.audit.log({
      actorUserId: actor.userId,
      actorRole: actor.roles.join(','),
      action: 'CALENDAR_EVENT_MANUAL_UPSERT',
      resourceType: 'ECONOMIC_EVENT',
      resourceId: res.event.id,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        externalEventId: res.event.externalId,
        status: res.event.status,
        version: res.event.version,
      },
    });
    return res;
  }
}
