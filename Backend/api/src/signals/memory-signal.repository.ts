import {
  SignalDto,
  SignalLifecycleEventDto,
  SignalStatus,
  Timeframe,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  CreateSignalInput,
  OUTBOX_MAX_PUBLISH_ATTEMPTS,
  SignalOutboxRecord,
  SignalQueryParams,
  SignalRepository,
  TransitionSignalInput,
} from './signal-repository.interface';

function eventTypeForStatus(
  status: SignalStatus,
): SignalOutboxRecord['eventType'] {
  if (status === SignalStatus.CANCELLED) return 'signals:cancelled';
  if (status === SignalStatus.EXPIRED) return 'signals:expired';
  return 'signals:updated';
}

@Injectable()
export class MemorySignalRepository implements SignalRepository {
  private readonly signals = new Map<string, SignalDto>();
  private readonly byDedupe = new Map<string, string>();
  private readonly events = new Map<string, SignalLifecycleEventDto[]>();
  private readonly eventKeys = new Set<string>();
  private readonly outbox: SignalOutboxRecord[] = [];
  private lifecycleSeq = 0;
  private outboxSeq = 0;

  public async createWithOutbox(input: CreateSignalInput) {
    if (this.byDedupe.has(input.dedupeKey)) {
      const existing = this.signals.get(this.byDedupe.get(input.dedupeKey)!) ?? null;
      return { created: false, duplicate: true, signal: existing, outbox: null };
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    const signal: SignalDto = {
      id,
      strategyVersionId: input.strategyVersionId,
      strategyCode: input.strategyCode,
      strategyVersion: input.strategyVersion,
      provider: input.provider,
      brokerServer: input.brokerServer,
      symbol: input.symbol,
      brokerSymbol: input.brokerSymbol,
      timeframe: input.timeframe,
      direction: input.direction,
      status: SignalStatus.PENDING,
      source: input.source,
      entryMode: input.entryMode,
      priceBasis: input.priceBasis,
      entryPrice: input.entryPrice ?? null,
      entryLow: input.entryLow ?? null,
      entryHigh: input.entryHigh ?? null,
      stopLoss: input.stopLoss,
      tp1: input.tp1,
      tp2: input.tp2 ?? null,
      pdh: input.pdh ?? null,
      pdl: input.pdl ?? null,
      mlp: input.mlp ?? null,
      averageEntryRef: input.averageEntryRef ?? null,
      sessionDate: input.sessionDate.toISOString(),
      sourceCandleTime: input.sourceCandleTime ? input.sourceCandleTime.toISOString() : null,
      sourceEventId: input.sourceEventId,
      activatedAt: null,
      expiresAt: input.expiresAt ? input.expiresAt.toISOString() : null,
      closedAt: null,
      isSimulated: input.isSimulated,
      dataQualityStatus: input.dataQualityStatus,
      dedupeKey: input.dedupeKey,
      version: 1,
      metadata: input.metadata ?? null,
      createdAt: now,
      updatedAt: now,
    };

    this.signals.set(id, signal);
    this.byDedupe.set(input.dedupeKey, id);

    this.lifecycleSeq += 1;
    const lc: SignalLifecycleEventDto = {
      id: randomUUID(),
      signalId: id,
      sequence: this.lifecycleSeq,
      cursor: String(this.lifecycleSeq),
      fromStatus: null,
      toStatus: SignalStatus.PENDING,
      triggerPrice: input.entryPrice ?? null,
      sourceTimestamp: (input.sourceCandleTime ?? input.sessionDate).toISOString(),
      sourceEventId: input.sourceEventId,
      reason: 'SIGNAL_CREATED',
      isSimulated: input.isSimulated,
      metadata: input.metadata ?? null,
      createdAt: now,
    };
    this.events.set(id, [lc]);
    this.eventKeys.add(`${id}|${input.sourceEventId}|${SignalStatus.PENDING}`);

    this.outboxSeq += 1;
    const ob: SignalOutboxRecord = {
      id: randomUUID(),
      sequence: this.outboxSeq,
      cursor: String(this.outboxSeq),
      signalId: id,
      eventType: 'signals:created',
      symbol: signal.symbol,
      timeframe: signal.timeframe,
      strategyCode: signal.strategyCode,
      payload: {
        type: 'signals:created',
        eventId: lc.id,
        sequence: this.outboxSeq,
        cursor: String(this.outboxSeq),
        source: signal.provider,
        isSimulated: signal.isSimulated,
        fromStatus: null,
        toStatus: SignalStatus.PENDING,
        reason: 'SIGNAL_CREATED',
        signal: { ...signal },
        emittedAt: now,
      },
      publishedAt: null,
      publishAttempts: 0,
    };
    this.outbox.push(ob);

    return { created: true, duplicate: false, signal: { ...signal }, outbox: { ...ob } };
  }

  public async transitionWithOutbox(input: TransitionSignalInput) {
    const rec = this.signals.get(input.signalId);
    if (!rec) {
      return { transitioned: false, duplicate: false, conflict: true, signal: null, event: null, outbox: null };
    }
    const dedupe = `${input.signalId}|${input.sourceEventId}|${input.toStatus}`;
    if (this.eventKeys.has(dedupe)) {
      return { transitioned: false, duplicate: true, conflict: false, signal: { ...rec }, event: null, outbox: null };
    }
    if (rec.version !== input.expectedVersion || rec.status !== input.fromStatus) {
      return { transitioned: false, duplicate: false, conflict: true, signal: { ...rec }, event: null, outbox: null };
    }

    const now = new Date().toISOString();
    rec.status = input.toStatus;
    rec.version += 1;
    rec.updatedAt = now;
    if (input.toStatus === SignalStatus.ACTIVE && !rec.activatedAt) {
      rec.activatedAt = input.sourceTimestamp.toISOString();
    }
    if (
      input.toStatus === SignalStatus.TP2_HIT ||
      input.toStatus === SignalStatus.SL_HIT ||
      input.toStatus === SignalStatus.EXPIRED ||
      input.toStatus === SignalStatus.CANCELLED
    ) {
      rec.closedAt = input.sourceTimestamp.toISOString();
    }

    this.lifecycleSeq += 1;
    const lc: SignalLifecycleEventDto = {
      id: randomUUID(),
      signalId: rec.id,
      sequence: this.lifecycleSeq,
      cursor: String(this.lifecycleSeq),
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      triggerPrice: input.triggerPrice ?? null,
      sourceTimestamp: input.sourceTimestamp.toISOString(),
      sourceEventId: input.sourceEventId,
      reason: input.reason,
      isSimulated: input.isSimulated,
      metadata: input.metadata ?? null,
      createdAt: now,
    };
    const list = this.events.get(rec.id) ?? [];
    list.push(lc);
    this.events.set(rec.id, list);
    this.eventKeys.add(dedupe);

    const eventType = eventTypeForStatus(input.toStatus);
    this.outboxSeq += 1;
    const ob: SignalOutboxRecord = {
      id: randomUUID(),
      sequence: this.outboxSeq,
      cursor: String(this.outboxSeq),
      signalId: rec.id,
      eventType,
      symbol: rec.symbol,
      timeframe: rec.timeframe,
      strategyCode: rec.strategyCode,
      payload: {
        type: eventType,
        eventId: lc.id,
        sequence: this.outboxSeq,
        cursor: String(this.outboxSeq),
        source: rec.provider,
        isSimulated: rec.isSimulated,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        reason: input.reason,
        signal: { ...rec },
        emittedAt: now,
      },
      publishedAt: null,
      publishAttempts: 0,
    };
    this.outbox.push(ob);

    return {
      transitioned: true,
      duplicate: false,
      conflict: false,
      signal: { ...rec },
      event: lc,
      outbox: { ...ob },
    };
  }

  public async findById(id: string): Promise<SignalDto | null> {
    const s = this.signals.get(id);
    return s ? { ...s } : null;
  }

  public async findMany(params: SignalQueryParams): Promise<{ items: SignalDto[]; total: number }> {
    let all = Array.from(this.signals.values());
    if (params.symbol) {
      const sym = params.symbol.toUpperCase();
      all = all.filter((s) => s.symbol === sym);
    }
    if (params.timeframe) all = all.filter((s) => s.timeframe === params.timeframe);
    if (params.status) all = all.filter((s) => s.status === params.status);
    if (params.statuses && params.statuses.length > 0) {
      const set = new Set(params.statuses);
      all = all.filter((s) => set.has(s.status));
    }
    if (params.strategyCode) all = all.filter((s) => s.strategyCode === params.strategyCode);
    if (params.from) all = all.filter((s) => new Date(s.createdAt) >= params.from!);
    if (params.to) all = all.filter((s) => new Date(s.createdAt) <= params.to!);

    all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const total = all.length;
    const start = (params.page - 1) * params.limit;
    return { items: all.slice(start, start + params.limit).map((s) => ({ ...s })), total };
  }

  public async findActiveForSymbol(symbol: string, timeframe?: Timeframe): Promise<SignalDto[]> {
    const active = new Set([SignalStatus.PENDING, SignalStatus.ACTIVE, SignalStatus.TP1_HIT]);
    const sym = symbol.toUpperCase();
    return Array.from(this.signals.values())
      .filter((s) => s.symbol === sym && (!timeframe || s.timeframe === timeframe) && active.has(s.status))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((s) => ({ ...s }));
  }

  public async findEvents(signalId: string): Promise<SignalLifecycleEventDto[]> {
    return (this.events.get(signalId) ?? []).map((e) => ({ ...e }));
  }

  public async findUnpublishedOutbox(limit: number): Promise<SignalOutboxRecord[]> {
    return this.outbox
      .filter((o) => o.publishedAt === null && o.publishAttempts < OUTBOX_MAX_PUBLISH_ATTEMPTS)
      .slice(0, limit)
      .map((o) => ({ ...o }));
  }

  public async findOutboxSince(sinceSequence: number, limit: number): Promise<SignalOutboxRecord[]> {
    return this.outbox
      .filter((o) => o.sequence > sinceSequence)
      .slice(0, limit)
      .map((o) => ({ ...o }));
  }

  public async getMaxOutboxSequence(): Promise<number> {
    return this.outboxSeq;
  }

  public async markOutboxPublished(id: string): Promise<void> {
    const rec = this.outbox.find((o) => o.id === id);
    if (rec) rec.publishedAt = new Date().toISOString();
  }

  public async markOutboxFailed(id: string, _errorMessage: string): Promise<void> {
    const rec = this.outbox.find((o) => o.id === id);
    if (rec) rec.publishAttempts += 1;
  }
}
