import {
  JournalEntrySource,
  JournalTradeDirection,
  PHASE6_ANALYTICS_VERSION,
} from '@bui-help/shared-types';
import {
  calculateClosedTradeAnalytics,
  ClosedTradeInput,
  FullAnalyticsResult,
} from '@bui-help/trading-core';
import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash } from 'crypto';
import { AccountsService } from '../accounts/accounts.service';
import { AppConfigService } from '../config/app-config.service';
import { JOURNAL_MUTATED_CHANNEL, JournalService } from '../journal/journal.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';

export interface AnalyticsFilterInput {
  userId: string;
  accountId?: string;
  from?: string;
  to?: string;
  symbol?: string;
  strategyId?: string;
  direction?: JournalTradeDirection;
  currency?: string;
  source?: JournalEntrySource;
  startingBalance?: string;
}

@Injectable()
export class AnalyticsService implements OnModuleInit, OnModuleDestroy {
  private readonly userCacheEpoch = new Map<string, number>();
  private readonly handler: EventHandler = (_ch, raw) => {
    try {
      const { userId } = JSON.parse(raw) as { userId?: string };
      if (userId) {
        this.userCacheEpoch.set(userId, (this.userCacheEpoch.get(userId) ?? 0) + 1);
      }
    } catch {
      // Ignore malformed event
    }
  };

  constructor(
    private readonly config: AppConfigService,
    private readonly journal: JournalService,
    private readonly accounts: AccountsService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.bus.subscribe(JOURNAL_MUTATED_CHANNEL, this.handler);
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(JOURNAL_MUTATED_CHANNEL, this.handler);
  }

  public async computeForUser(filter: AnalyticsFilterInput): Promise<FullAnalyticsResult> {
    if (filter.accountId) {
      // Enforce account ownership — never leak another user's analytics!
      await this.accounts.getOwned(filter.accountId, filter.userId);
    }

    const epoch = this.userCacheEpoch.get(filter.userId) ?? 0;
    const keyHash = createHash('sha256')
      .update(
        JSON.stringify({
          accountId: filter.accountId ?? null,
          from: filter.from ?? null,
          to: filter.to ?? null,
          symbol: filter.symbol ?? null,
          strategyId: filter.strategyId ?? null,
          direction: filter.direction ?? null,
          currency: filter.currency ?? null,
          source: filter.source ?? null,
          startingBalance: filter.startingBalance ?? null,
        }),
      )
      .digest('hex')
      .slice(0, 16);
    const cacheKey = `analytics:${filter.userId}:v${PHASE6_ANALYTICS_VERSION}:e${epoch}:${keyHash}`;

    const cached = await this.bus.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached) as FullAnalyticsResult;
      } catch {
        // Recompute on corrupt cache entry
      }
    }

    const entries = await this.journal.listClosedForAnalytics({
      userId: filter.userId,
      brokerAccountId: filter.accountId,
      symbol: filter.symbol,
      strategyId: filter.strategyId,
      direction: filter.direction,
      source: filter.source,
      currency: filter.currency,
      from: filter.from ? new Date(filter.from) : undefined,
      to: filter.to ? new Date(filter.to) : undefined,
    });

    const tradeInputs: ClosedTradeInput[] = entries.map((e) => ({
      id: e.id,
      symbol: e.symbol,
      direction: e.direction,
      strategyId: e.strategyId,
      source: e.source,
      accountCurrency: e.accountCurrency,
      isSimulated: e.isSimulated,
      closedAt: e.closedAt ?? e.entryDate,
      grossProfit: e.grossProfit,
      commission: e.commission,
      swap: e.swap,
      otherFees: e.otherFees,
      netProfit: e.netProfit,
      initialRiskAmount: e.initialRiskAmount,
    }));

    const result = calculateClosedTradeAnalytics(tradeInputs, {
      targetCurrency: filter.currency ?? tradeInputs[0]?.accountCurrency ?? 'USD',
      usdToUscRate: this.config.riskUsdToUscRate,
      startingBalance: filter.startingBalance ?? null,
      dateFrom: filter.from ?? null,
      dateTo: filter.to ?? null,
    });

    await this.bus.set(cacheKey, JSON.stringify(result), this.config.analyticsCacheTtlSec);
    return result;
  }
}
