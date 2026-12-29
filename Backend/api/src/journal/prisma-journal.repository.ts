import {
  JournalEntryDto,
  JournalEntrySource,
  JournalEntryStatus,
  JournalImportJobDto,
  JournalImportStatus,
  JournalTradeDirection,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PrismaService } from '../database/prisma.service';
import {
  CreateJournalEntryInput,
  JournalQueryFilter,
  JournalRepository,
  ParsedCsvImportRow,
  UpdateJournalEntryInput,
} from './journal-repository.interface';

function decStr(v: unknown, dp?: number): string | null {
  if (v === null || v === undefined) return null;
  if (dp === undefined) return String(v);
  try {
    return new Decimal(String(v)).toFixed(dp);
  } catch {
    return String(v);
  }
}

function toDto(row: {
  id: string;
  userId: string;
  brokerAccountId: string | null;
  source: string;
  provider: string | null;
  externalTradeId: string | null;
  symbol: string | null;
  direction: string | null;
  volume: unknown;
  entryPrice: unknown;
  exitPrice: unknown;
  stopLoss: unknown;
  takeProfit: unknown;
  openedAt: Date | null;
  closedAt: Date | null;
  grossProfit: unknown;
  commission: unknown;
  swap: unknown;
  otherFees: unknown;
  netProfit: unknown;
  accountCurrency: string;
  initialRiskAmount: unknown;
  plannedRiskReward: unknown;
  realizedRMultiple: unknown;
  strategyId: string | null;
  entryDate: Date;
  title: string;
  notes: string;
  emotion: string | null;
  mistakeCategory: string | null;
  setup: string | null;
  tags: string[];
  status: string;
  isSimulated: boolean;
  importJobId: string | null;
  createdAt: Date;
  updatedAt: Date;
}): JournalEntryDto {
  return {
    id: row.id,
    userId: row.userId,
    brokerAccountId: row.brokerAccountId,
    source: row.source as JournalEntrySource,
    provider: row.provider,
    externalTradeId: row.externalTradeId,
    symbol: row.symbol,
    direction: row.direction as JournalTradeDirection | null,
    volume: decStr(row.volume),
    entryPrice: decStr(row.entryPrice),
    exitPrice: decStr(row.exitPrice),
    stopLoss: decStr(row.stopLoss),
    takeProfit: decStr(row.takeProfit),
    openedAt: row.openedAt ? row.openedAt.toISOString() : null,
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    grossProfit: decStr(row.grossProfit),
    commission: decStr(row.commission),
    swap: decStr(row.swap),
    otherFees: decStr(row.otherFees),
    netProfit: decStr(row.netProfit, 4),
    accountCurrency: row.accountCurrency,
    initialRiskAmount: decStr(row.initialRiskAmount),
    plannedRiskReward: decStr(row.plannedRiskReward),
    realizedRMultiple: decStr(row.realizedRMultiple, 4),
    strategyId: row.strategyId,
    entryDate: row.entryDate.toISOString(),
    title: row.title,
    notes: row.notes,
    emotion: row.emotion,
    mistakeCategory: row.mistakeCategory,
    setup: row.setup,
    tags: row.tags,
    status: row.status as JournalEntryStatus,
    isSimulated: row.isSimulated,
    importJobId: row.importJobId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toJobDto(row: {
  id: string;
  userId: string;
  brokerAccountId: string | null;
  idempotencyKey: string;
  source: string;
  timezone: string;
  accountCurrency: string;
  status: string;
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  errorRows: number;
  importedRows: number;
  errorReportJson: unknown;
  confirmedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): JournalImportJobDto {
  return {
    id: row.id,
    userId: row.userId,
    brokerAccountId: row.brokerAccountId,
    idempotencyKey: row.idempotencyKey,
    source: row.source as JournalEntrySource,
    timezone: row.timezone,
    accountCurrency: row.accountCurrency,
    status: row.status as JournalImportStatus,
    totalRows: row.totalRows,
    validRows: row.validRows,
    duplicateRows: row.duplicateRows,
    errorRows: row.errorRows,
    importedRows: row.importedRows,
    errorReport: Array.isArray(row.errorReportJson)
      ? (row.errorReportJson as JournalImportJobDto['errorReport'])
      : [],
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class PrismaJournalRepository implements JournalRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async createEntry(
    input: CreateJournalEntryInput,
  ): Promise<{ entry: JournalEntryDto; duplicate: boolean }> {
    if (input.provider && input.externalTradeId) {
      const existing = await this.prisma.journalEntry.findFirst({
        where: { userId: input.userId, provider: input.provider, externalTradeId: input.externalTradeId },
      });
      if (existing) return { entry: toDto(existing), duplicate: true };
    }
    try {
      const row = await this.prisma.journalEntry.create({
        data: {
          userId: input.userId,
          brokerAccountId: input.brokerAccountId ?? null,
          source: input.source,
          provider: input.provider ?? null,
          externalTradeId: input.externalTradeId ?? null,
          symbol: input.symbol ? input.symbol.toUpperCase() : null,
          direction: input.direction ?? null,
          volume: input.volume ?? null,
          entryPrice: input.entryPrice ?? null,
          exitPrice: input.exitPrice ?? null,
          stopLoss: input.stopLoss ?? null,
          takeProfit: input.takeProfit ?? null,
          openedAt: input.openedAt ?? null,
          closedAt: input.closedAt ?? null,
          grossProfit: input.grossProfit ?? null,
          commission: input.commission ?? null,
          swap: input.swap ?? null,
          otherFees: input.otherFees ?? null,
          netProfit: input.netProfit ?? null,
          pnlSummary: input.netProfit ?? null,
          accountCurrency: input.accountCurrency.toUpperCase(),
          initialRiskAmount: input.initialRiskAmount ?? null,
          plannedRiskReward: input.plannedRiskReward ?? null,
          realizedRMultiple: input.realizedRMultiple ?? null,
          strategyId: input.strategyId ?? null,
          entryDate: input.entryDate,
          title: input.title,
          notes: input.notes,
          emotion: input.emotion ?? null,
          mistakeCategory: input.mistakeCategory ?? null,
          setup: input.setup ?? null,
          tags: input.tags ?? [],
          status: JournalEntryStatus.CLOSED,
          isSimulated: input.isSimulated,
          importJobId: input.importJobId ?? null,
        },
      });
      return { entry: toDto(row), duplicate: false };
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002' && input.provider && input.externalTradeId) {
        const dup = await this.prisma.journalEntry.findFirst({
          where: { userId: input.userId, provider: input.provider, externalTradeId: input.externalTradeId },
        });
        if (dup) return { entry: toDto(dup), duplicate: true };
      }
      throw err;
    }
  }

  public async listEntries(filter: JournalQueryFilter): Promise<{ items: JournalEntryDto[]; total: number }> {
    const where: Record<string, unknown> = {
      userId: filter.userId,
      deletedAt: null,
      status: { not: JournalEntryStatus.ARCHIVED },
    };
    if (filter.brokerAccountId) where.brokerAccountId = filter.brokerAccountId;
    if (filter.symbol) where.symbol = filter.symbol.toUpperCase();
    if (filter.strategyId) where.strategyId = filter.strategyId;
    if (filter.direction) where.direction = filter.direction;
    if (filter.source) where.source = filter.source;
    if (filter.currency) where.accountCurrency = filter.currency.toUpperCase();
    if (filter.from || filter.to) {
      where.entryDate = {
        ...(filter.from ? { gte: filter.from } : {}),
        ...(filter.to ? { lte: filter.to } : {}),
      };
    }
    if (filter.outcome === 'WIN') where.netProfit = { gt: 0 };
    if (filter.outcome === 'LOSS') where.netProfit = { lt: 0 };
    if (filter.outcome === 'BREAKEVEN') where.netProfit = { equals: 0 };

    const [rows, total] = await Promise.all([
      this.prisma.journalEntry.findMany({
        where,
        orderBy: [{ closedAt: 'desc' }, { entryDate: 'desc' }, { id: 'asc' }],
        skip: (filter.page - 1) * filter.limit,
        take: filter.limit,
      }),
      this.prisma.journalEntry.count({ where }),
    ]);
    return { items: rows.map(toDto), total };
  }

  public async listClosedForAnalytics(
    filter: Omit<JournalQueryFilter, 'page' | 'limit' | 'outcome'>,
  ): Promise<JournalEntryDto[]> {
    const where: Record<string, unknown> = {
      userId: filter.userId,
      deletedAt: null,
      status: JournalEntryStatus.CLOSED,
      closedAt: { not: null },
    };
    if (filter.brokerAccountId) where.brokerAccountId = filter.brokerAccountId;
    if (filter.symbol) where.symbol = filter.symbol.toUpperCase();
    if (filter.strategyId) where.strategyId = filter.strategyId;
    if (filter.direction) where.direction = filter.direction;
    if (filter.source) where.source = filter.source;
    if (filter.currency) where.accountCurrency = filter.currency.toUpperCase();
    if (filter.from || filter.to) {
      where.closedAt = {
        not: null,
        ...(filter.from ? { gte: filter.from } : {}),
        ...(filter.to ? { lte: filter.to } : {}),
      };
    }
    const rows = await this.prisma.journalEntry.findMany({
      where,
      orderBy: [{ closedAt: 'asc' }, { id: 'asc' }],
      take: 10000,
    });
    return rows.map(toDto);
  }

  public async findByIdForUser(id: string, userId: string): Promise<JournalEntryDto | null> {
    const row = await this.prisma.journalEntry.findFirst({
      where: { id, userId, deletedAt: null, status: { not: JournalEntryStatus.ARCHIVED } },
    });
    return row ? toDto(row) : null;
  }

  public async updateEntry(
    id: string,
    userId: string,
    patch: UpdateJournalEntryInput,
  ): Promise<JournalEntryDto | null> {
    const existing = await this.prisma.journalEntry.findFirst({
      where: { id, userId, deletedAt: null, status: { not: JournalEntryStatus.ARCHIVED } },
    });
    if (!existing) return null;

    const editableFinancials =
      existing.source === JournalEntrySource.MANUAL ||
      existing.source === JournalEntrySource.MOCK_ACCOUNT;

    const row = await this.prisma.journalEntry.update({
      where: { id: existing.id },
      data: {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        ...(patch.emotion !== undefined ? { emotion: patch.emotion } : {}),
        ...(patch.mistakeCategory !== undefined ? { mistakeCategory: patch.mistakeCategory } : {}),
        ...(patch.setup !== undefined ? { setup: patch.setup } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        ...(patch.strategyId !== undefined ? { strategyId: patch.strategyId } : {}),
        ...(editableFinancials && patch.symbol !== undefined
          ? { symbol: patch.symbol ? patch.symbol.toUpperCase() : null }
          : {}),
        ...(editableFinancials && patch.direction !== undefined ? { direction: patch.direction } : {}),
        ...(editableFinancials && patch.grossProfit !== undefined ? { grossProfit: patch.grossProfit } : {}),
        ...(editableFinancials && patch.commission !== undefined ? { commission: patch.commission } : {}),
        ...(editableFinancials && patch.swap !== undefined ? { swap: patch.swap } : {}),
        ...(editableFinancials && patch.otherFees !== undefined ? { otherFees: patch.otherFees } : {}),
        ...(editableFinancials && patch.netProfit !== undefined
          ? { netProfit: patch.netProfit, pnlSummary: patch.netProfit }
          : {}),
        ...(editableFinancials && patch.initialRiskAmount !== undefined
          ? { initialRiskAmount: patch.initialRiskAmount }
          : {}),
        ...(editableFinancials && patch.realizedRMultiple !== undefined
          ? { realizedRMultiple: patch.realizedRMultiple }
          : {}),
        ...(editableFinancials && patch.closedAt !== undefined ? { closedAt: patch.closedAt } : {}),
      },
    });
    return toDto(row);
  }

  public async archiveEntry(id: string, userId: string): Promise<boolean> {
    const existing = await this.prisma.journalEntry.findFirst({
      where: { id, userId, deletedAt: null, status: { not: JournalEntryStatus.ARCHIVED } },
    });
    if (!existing) return false;
    await this.prisma.journalEntry.update({
      where: { id: existing.id },
      data: { status: JournalEntryStatus.ARCHIVED, deletedAt: new Date() },
    });
    return true;
  }

  public async hasExternalTrade(userId: string, provider: string, externalTradeId: string): Promise<boolean> {
    const found = await this.prisma.journalEntry.findFirst({
      where: { userId, provider, externalTradeId },
      select: { id: true },
    });
    return Boolean(found);
  }

  public async createImportJob(input: {
    userId: string;
    brokerAccountId?: string | null;
    idempotencyKey: string;
    timezone: string;
    accountCurrency: string;
    rows: ParsedCsvImportRow[];
  }): Promise<{ job: JournalImportJobDto; existing: boolean }> {
    const existing = await this.prisma.journalImportJob.findUnique({
      where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
    });
    if (existing) return { job: toJobDto(existing), existing: true };

    const errorRows = input.rows.filter((r) => Boolean(r.error));
    const dupRows = input.rows.filter((r) => !r.error && r.isDuplicate);
    const validRows = input.rows.filter((r) => !r.error && !r.isDuplicate);

    const job = await this.prisma.$transaction(async (tx) => {
      const created = await tx.journalImportJob.create({
        data: {
          userId: input.userId,
          brokerAccountId: input.brokerAccountId ?? null,
          idempotencyKey: input.idempotencyKey,
          timezone: input.timezone,
          accountCurrency: input.accountCurrency.toUpperCase(),
          status: JournalImportStatus.PREVIEWED,
          totalRows: input.rows.length,
          validRows: validRows.length,
          duplicateRows: dupRows.length,
          errorRows: errorRows.length,
          errorReportJson: errorRows.map((r) => ({ rowNumber: r.rowNumber, message: r.error! })),
        },
      });
      await tx.journalImportItem.createMany({
        data: input.rows.map((r) => ({
          jobId: created.id,
          rowNumber: r.rowNumber,
          externalId: r.externalTradeId,
          status: r.error ? 'ERROR' : r.isDuplicate ? 'DUPLICATE' : 'VALID',
          errorMessage: r.error ?? null,
          parsedRowJson: r as unknown as object,
        })),
      });
      return created;
    });
    return { job: toJobDto(job), existing: false };
  }

  public async getImportJobForUser(
    id: string,
    userId: string,
  ): Promise<{ job: JournalImportJobDto; rows: ParsedCsvImportRow[] } | null> {
    const found = await this.prisma.journalImportJob.findFirst({
      where: { id, userId },
      include: { items: { orderBy: { rowNumber: 'asc' } } },
    });
    if (!found) return null;
    return {
      job: toJobDto(found),
      rows: found.items.map((it) => it.parsedRowJson as unknown as ParsedCsvImportRow),
    };
  }

  public async updateImportJobStatus(
    id: string,
    userId: string,
    patch: { status: JournalImportStatus; importedRows: number; confirmedAt?: Date; completedAt?: Date },
  ): Promise<JournalImportJobDto | null> {
    const existing = await this.prisma.journalImportJob.findFirst({ where: { id, userId } });
    if (!existing) return null;
    const row = await this.prisma.journalImportJob.update({
      where: { id: existing.id },
      data: {
        status: patch.status,
        importedRows: patch.importedRows,
        ...(patch.confirmedAt ? { confirmedAt: patch.confirmedAt } : {}),
        ...(patch.completedAt ? { completedAt: patch.completedAt } : {}),
      },
    });
    return toJobDto(row);
  }
}
