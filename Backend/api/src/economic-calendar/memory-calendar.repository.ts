import {
  EconomicEventDto,
  EconomicEventStatus,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  CalendarQueryFilter,
  CalendarRepository,
  UpsertCalendarEventResult,
} from './calendar-repository.interface';
import { RichEconomicEvent } from './providers/calendar-providers';

@Injectable()
export class MemoryCalendarRepository implements CalendarRepository {
  private readonly byKey = new Map<string, EconomicEventDto>();
  private readonly byId = new Map<string, EconomicEventDto>();

  public async upsertEvent(input: RichEconomicEvent): Promise<UpsertCalendarEventResult> {
    const key = `${input.provider}:${input.externalEventId}`;
    const existing = this.byKey.get(key);
    const nowIso = new Date().toISOString();

    if (!existing) {
      const created: EconomicEventDto = {
        id: randomUUID(),
        provider: input.provider,
        externalId: input.externalEventId,
        title: input.name,
        country: input.country,
        currency: input.currency.toUpperCase(),
        category: input.category,
        impact: input.impact,
        status: input.status,
        version: 1,
        scheduledAt: input.scheduledAtUtc,
        actual: input.actual,
        forecast: input.forecast,
        previous: input.previous,
        revisedPrevious: input.revisedPrevious,
        unit: input.unit,
        sourceUrl: input.sourceUrl,
        sourceTimezone: input.sourceTimezone,
        isSimulated: input.isSimulated,
        lastSyncedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.byKey.set(key, created);
      this.byId.set(created.id, created);
      return {
        event: { ...created },
        created: true,
        versionChanged: false,
        statusChanged: false,
        scheduleChanged: false,
        actualConfirmed: created.actual !== null && created.status === EconomicEventStatus.RELEASED,
      };
    }

    const scheduleChanged = existing.scheduledAt !== input.scheduledAtUtc;
    const statusChanged = existing.status !== input.status;
    const valueChanged =
      existing.actual !== input.actual ||
      existing.forecast !== input.forecast ||
      existing.previous !== input.previous ||
      existing.revisedPrevious !== input.revisedPrevious;
    const versionChanged = scheduleChanged || statusChanged || valueChanged;
    const actualConfirmed = existing.actual === null && input.actual !== null;

    const updated: EconomicEventDto = {
      ...existing,
      title: input.name,
      country: input.country,
      currency: input.currency.toUpperCase(),
      category: input.category,
      impact: input.impact,
      status: input.status,
      version: versionChanged ? existing.version + 1 : existing.version,
      scheduledAt: input.scheduledAtUtc,
      actual: input.actual,
      forecast: input.forecast,
      previous: input.previous,
      revisedPrevious: input.revisedPrevious,
      unit: input.unit,
      sourceUrl: input.sourceUrl,
      sourceTimezone: input.sourceTimezone,
      isSimulated: input.isSimulated,
      lastSyncedAt: nowIso,
      updatedAt: nowIso,
    };
    this.byKey.set(key, updated);
    this.byId.set(updated.id, updated);
    return {
      event: { ...updated },
      created: false,
      versionChanged,
      statusChanged,
      scheduleChanged,
      actualConfirmed,
    };
  }

  public async listEvents(
    filter: CalendarQueryFilter,
  ): Promise<{ items: EconomicEventDto[]; total: number }> {
    const all = Array.from(this.byId.values()).filter((e) => {
      const t = new Date(e.scheduledAt).getTime();
      if (filter.from && t < filter.from.getTime()) return false;
      if (filter.to && t > filter.to.getTime()) return false;
      if (filter.currency && e.currency.toUpperCase() !== filter.currency.toUpperCase()) return false;
      if (filter.country && e.country.toLowerCase() !== filter.country.toLowerCase()) return false;
      if (filter.impact && e.impact !== filter.impact) return false;
      if (filter.category && e.category.toUpperCase() !== filter.category.toUpperCase()) return false;
      if (filter.status && e.status !== filter.status) return false;
      return true;
    });
    all.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.externalId.localeCompare(b.externalId));
    const start = (filter.page - 1) * filter.limit;
    return {
      items: all.slice(start, start + filter.limit).map((x) => ({ ...x })),
      total: all.length,
    };
  }

  public async findById(id: string): Promise<EconomicEventDto | null> {
    const found = this.byId.get(id);
    return found ? { ...found } : null;
  }

  public async countAll(): Promise<number> {
    return this.byId.size;
  }
}
