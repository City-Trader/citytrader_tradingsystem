import {
  EconomicEventDto,
  EconomicEventStatus,
  EconomicImpact,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  CalendarQueryFilter,
  CalendarRepository,
  UpsertCalendarEventResult,
} from './calendar-repository.interface';
import { RichEconomicEvent } from './providers/calendar-providers';

function toDto(row: {
  id: string;
  provider: string;
  externalEventId: string;
  name: string;
  country: string;
  currency: string;
  category: string;
  impact: string;
  status: string;
  version: number;
  scheduledAt: Date;
  actual: string | null;
  forecast: string | null;
  previous: string | null;
  revisedPrevious: string | null;
  unit: string | null;
  sourceUrl: string | null;
  sourceTimezone: string | null;
  isSimulated: boolean;
  lastSyncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}): EconomicEventDto {
  return {
    id: row.id,
    provider: row.provider,
    externalId: row.externalEventId,
    title: row.name,
    country: row.country,
    currency: row.currency,
    category: row.category,
    impact: row.impact as EconomicImpact,
    status: row.status as EconomicEventStatus,
    version: row.version,
    scheduledAt: row.scheduledAt.toISOString(),
    actual: row.actual,
    forecast: row.forecast,
    previous: row.previous,
    revisedPrevious: row.revisedPrevious,
    unit: row.unit,
    sourceUrl: row.sourceUrl,
    sourceTimezone: row.sourceTimezone,
    isSimulated: row.isSimulated,
    lastSyncedAt: row.lastSyncedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class PrismaCalendarRepository implements CalendarRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async upsertEvent(input: RichEconomicEvent): Promise<UpsertCalendarEventResult> {
    const existing = await this.prisma.economicEvent.findUnique({
      where: {
        provider_externalEventId: {
          provider: input.provider,
          externalEventId: input.externalEventId,
        },
      },
    });
    const scheduledAtDate = new Date(input.scheduledAtUtc);
    const now = new Date();

    if (!existing) {
      const created = await this.prisma.economicEvent.create({
        data: {
          provider: input.provider,
          externalEventId: input.externalEventId,
          name: input.name,
          country: input.country,
          currency: input.currency.toUpperCase(),
          category: input.category,
          impact: input.impact,
          status: input.status,
          version: 1,
          scheduledAt: scheduledAtDate,
          actual: input.actual,
          forecast: input.forecast,
          previous: input.previous,
          revisedPrevious: input.revisedPrevious,
          unit: input.unit,
          sourceUrl: input.sourceUrl,
          sourceTimezone: input.sourceTimezone,
          isSimulated: input.isSimulated,
          rawPayloadJson: (input.rawPayloadJson ?? undefined) as object | undefined,
          lastSyncedAt: now,
        },
      });
      return {
        event: toDto(created),
        created: true,
        versionChanged: false,
        statusChanged: false,
        scheduleChanged: false,
        actualConfirmed: created.actual !== null && input.status === EconomicEventStatus.RELEASED,
      };
    }

    const scheduleChanged = existing.scheduledAt.getTime() !== scheduledAtDate.getTime();
    const statusChanged = existing.status !== input.status;
    const valueChanged =
      existing.actual !== input.actual ||
      existing.forecast !== input.forecast ||
      existing.previous !== input.previous ||
      existing.revisedPrevious !== input.revisedPrevious;
    const versionChanged = scheduleChanged || statusChanged || valueChanged;
    const actualConfirmed = existing.actual === null && input.actual !== null;

    const updated = await this.prisma.economicEvent.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        country: input.country,
        currency: input.currency.toUpperCase(),
        category: input.category,
        impact: input.impact,
        status: input.status,
        version: versionChanged ? existing.version + 1 : existing.version,
        scheduledAt: scheduledAtDate,
        actual: input.actual,
        forecast: input.forecast,
        previous: input.previous,
        revisedPrevious: input.revisedPrevious,
        unit: input.unit,
        sourceUrl: input.sourceUrl,
        sourceTimezone: input.sourceTimezone,
        isSimulated: input.isSimulated,
        rawPayloadJson: (input.rawPayloadJson ?? undefined) as object | undefined,
        lastSyncedAt: now,
      },
    });

    return {
      event: toDto(updated),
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
    const where: Record<string, unknown> = {};
    if (filter.from || filter.to) {
      where.scheduledAt = {
        ...(filter.from ? { gte: filter.from } : {}),
        ...(filter.to ? { lte: filter.to } : {}),
      };
    }
    if (filter.currency) where.currency = filter.currency.toUpperCase();
    if (filter.country) where.country = { equals: filter.country, mode: 'insensitive' };
    if (filter.impact) where.impact = filter.impact;
    if (filter.category) where.category = filter.category.toUpperCase();
    if (filter.status) where.status = filter.status;

    const [rows, total] = await Promise.all([
      this.prisma.economicEvent.findMany({
        where,
        orderBy: [{ scheduledAt: 'asc' }, { externalEventId: 'asc' }],
        skip: (filter.page - 1) * filter.limit,
        take: filter.limit,
      }),
      this.prisma.economicEvent.count({ where }),
    ]);

    return { items: rows.map(toDto), total };
  }

  public async findById(id: string): Promise<EconomicEventDto | null> {
    const row = await this.prisma.economicEvent.findUnique({ where: { id } });
    return row ? toDto(row) : null;
  }

  public async countAll(): Promise<number> {
    return this.prisma.economicEvent.count();
  }
}
