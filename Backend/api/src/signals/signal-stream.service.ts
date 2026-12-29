import {
  SignalStreamEvent,
  Timeframe,
} from '@bui-help/shared-types';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AppConfigService } from '../config/app-config.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import {
  OUTBOX_MAX_PUBLISH_ATTEMPTS,
  SIGNAL_REPOSITORY,
  SignalRepository,
} from './signal-repository.interface';

export const SIGNALS_EVENTS_CHANNEL = 'signals:events';

@Injectable()
export class SignalStreamService implements OnModuleInit, OnModuleDestroy {
  public readonly serverEpoch = randomUUID();
  private readonly logger = new Logger(SignalStreamService.name);
  private readonly replayBuffer: SignalStreamEvent[] = [];
  private latestSequence = 0;
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(
    private readonly config: AppConfigService,
    @Inject(SIGNAL_REPOSITORY) private readonly repo: SignalRepository,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.flushOutbox();
    }, this.config.signalsOutboxPollMs);
    this.timer.unref?.();
  }

  public onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Drains durable unpublished outbox rows and publishes them to Redis/Memory Pub/Sub.
   * Safe to call immediately after transaction commit or on recovery poll after restart.
   */
  public async flushOutbox(batchSize = 50): Promise<number> {
    if (this.flushing) return 0;
    this.flushing = true;
    let published = 0;
    try {
      const pending = await this.repo.findUnpublishedOutbox(batchSize);
      for (const row of pending) {
        try {
          const event = row.payload as unknown as SignalStreamEvent;
          await this.bus.publish(SIGNALS_EVENTS_CHANNEL, JSON.stringify(event));
          await this.repo.markOutboxPublished(row.id);
          this.appendReplay(event);
          published += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'publish_failed';
          await this.repo.markOutboxFailed(row.id, msg);
          if (row.publishAttempts + 1 >= OUTBOX_MAX_PUBLISH_ATTEMPTS) {
            this.logger.error(
              { outboxId: row.id, attempts: row.publishAttempts + 1, err: msg },
              'Outbox event hit dead-letter limit; skipped from polling to prevent head-of-line blocking.',
            );
          } else {
            this.logger.warn({ outboxId: row.id, err: msg }, 'Outbox publish failed; will retry.');
          }
        }
      }
    } finally {
      this.flushing = false;
    }
    return published;
  }

  public async getReplaySince(params: {
    symbol: string;
    timeframe?: Timeframe;
    strategyId?: string;
    sinceSequence?: number;
  }): Promise<{ latestSequence: number; snapshotRequired: boolean; events: SignalStreamEvent[] }> {
    const { symbol, timeframe, strategyId, sinceSequence } = params;
    const durableMax = await this.repo.getMaxOutboxSequence();
    if (durableMax > this.latestSequence) {
      this.latestSequence = durableMax;
    }
    if (sinceSequence === undefined) {
      return { latestSequence: this.latestSequence, snapshotRequired: false, events: [] };
    }
    if (sinceSequence > this.latestSequence) {
      return { latestSequence: this.latestSequence, snapshotRequired: true, events: [] };
    }

    // Prefer durable repository outbox replay so reconnects survive restarts.
    const rows = await this.repo.findOutboxSince(sinceSequence, 200);
    if (rows.length === 200) {
      return { latestSequence: this.latestSequence, snapshotRequired: true, events: [] };
    }
    const sym = symbol.toUpperCase();
    const events = rows
      .map((r) => r.payload as unknown as SignalStreamEvent)
      .filter((e) => {
        if (e.signal.symbol !== sym) return false;
        if (timeframe && e.signal.timeframe !== timeframe) return false;
        if (strategyId && e.signal.strategyVersionId !== strategyId && e.signal.strategyCode !== strategyId) {
          return false;
        }
        return true;
      });
    const maxSeq = rows.length > 0 ? Math.max(...rows.map((r) => r.sequence)) : this.latestSequence;
    if (maxSeq > this.latestSequence) this.latestSequence = maxSeq;
    return { latestSequence: this.latestSequence, snapshotRequired: false, events };
  }

  public getLatestSequence(): number {
    return this.latestSequence;
  }

  private appendReplay(event: SignalStreamEvent): void {
    if (event.sequence > this.latestSequence) {
      this.latestSequence = event.sequence;
    }
    this.replayBuffer.push(event);
    const max = this.config.signalsReplayBufferSize;
    if (this.replayBuffer.length > max) {
      this.replayBuffer.splice(0, this.replayBuffer.length - max);
    }
  }
}
