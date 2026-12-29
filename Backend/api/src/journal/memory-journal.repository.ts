import {
  JournalEntryDto,
  JournalEntrySource,
  JournalEntryStatus,
  JournalImportJobDto,
  JournalImportStatus,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import Decimal from 'decimal.js';
import {
  CreateJournalEntryInput,
  JournalQueryFilter,
  JournalRepository,
  ParsedCsvImportRow,
  UpdateJournalEntryInput,
} from './journal-repository.interface';

@Injectable()
export class MemoryJournalRepository implements JournalRepository {
  private readonly entries = new Map<string, JournalEntryDto>();
  private readonly extIndex = new Map<string, string>();
  private readonly jobs = new Map<string, { job: JournalImportJobDto; rows: ParsedCsvImportRow[] }>();
  private readonly jobIdem = new Map<string, string>();

  public async createEntry(
    input: CreateJournalEntryInput,
  ): Promise<{ entry: JournalEntryDto; duplicate: boolean }> {
    const extKey =
      input.provider && input.externalTradeId
        ? `${input.userId}:${input.provider}:${input.externalTradeId}`
        : null;
    if (extKey && this.extIndex.has(extKey)) {
      return { entry: { ...this.entries.get(this.extIndex.get(extKey)!)! }, duplicate: true };
    }
    const now = new Date().toISOString();
    const rec: JournalEntryDto = {
      id: randomUUID(),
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
      openedAt: input.openedAt ? input.openedAt.toISOString() : null,
      closedAt: input.closedAt ? input.closedAt.toISOString() : null,
      grossProfit: input.grossProfit ?? null,
      commission: input.commission ?? null,
      swap: input.swap ?? null,
      otherFees: input.otherFees ?? null,
      netProfit: input.netProfit ?? null,
      accountCurrency: input.accountCurrency.toUpperCase(),
      initialRiskAmount: input.initialRiskAmount ?? null,
      plannedRiskReward: input.plannedRiskReward ?? null,
      realizedRMultiple: input.realizedRMultiple ?? null,
      strategyId: input.strategyId ?? null,
      entryDate: input.entryDate.toISOString(),
      title: input.title,
      notes: input.notes,
      emotion: input.emotion ?? null,
      mistakeCategory: input.mistakeCategory ?? null,
      setup: input.setup ?? null,
      tags: input.tags ? [...input.tags] : [],
      status: JournalEntryStatus.CLOSED,
      isSimulated: input.isSimulated,
      importJobId: input.importJobId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.entries.set(rec.id, rec);
    if (extKey) this.extIndex.set(extKey, rec.id);
    return { entry: { ...rec, tags: [...rec.tags] }, duplicate: false };
  }

  public async listEntries(filter: JournalQueryFilter): Promise<{ items: JournalEntryDto[]; total: number }> {
    const matched = this.filterEntries(filter).sort(
      (a, b) => (b.closedAt ?? b.entryDate).localeCompare(a.closedAt ?? a.entryDate) || a.id.localeCompare(b.id),
    );
    const start = (filter.page - 1) * filter.limit;
    return {
      items: matched.slice(start, start + filter.limit).map((e) => ({ ...e, tags: [...e.tags] })),
      total: matched.length,
    };
  }

  public async listClosedForAnalytics(
    filter: Omit<JournalQueryFilter, 'page' | 'limit' | 'outcome'>,
  ): Promise<JournalEntryDto[]> {
    return this.filterEntries({ ...filter, page: 1, limit: 10000 })
      .filter((e) => e.status === JournalEntryStatus.CLOSED && e.closedAt !== null)
      .map((e) => ({ ...e, tags: [...e.tags] }));
  }

  public async findByIdForUser(id: string, userId: string): Promise<JournalEntryDto | null> {
    const found = this.entries.get(id);
    if (!found || found.userId !== userId || found.status === JournalEntryStatus.ARCHIVED) return null;
    return { ...found, tags: [...found.tags] };
  }

  public async updateEntry(
    id: string,
    userId: string,
    patch: UpdateJournalEntryInput,
  ): Promise<JournalEntryDto | null> {
    const found = this.entries.get(id);
    if (!found || found.userId !== userId || found.status === JournalEntryStatus.ARCHIVED) return null;
    if (patch.title !== undefined) found.title = patch.title;
    if (patch.notes !== undefined) found.notes = patch.notes;
    if (patch.emotion !== undefined) found.emotion = patch.emotion;
    if (patch.mistakeCategory !== undefined) found.mistakeCategory = patch.mistakeCategory;
    if (patch.setup !== undefined) found.setup = patch.setup;
    if (patch.tags !== undefined) found.tags = [...patch.tags];
    if (patch.strategyId !== undefined) found.strategyId = patch.strategyId;

    // Protect authoritative imported broker financial fields
    if (found.source === JournalEntrySource.MANUAL || found.source === JournalEntrySource.MOCK_ACCOUNT) {
      if (patch.symbol !== undefined) found.symbol = patch.symbol ? patch.symbol.toUpperCase() : null;
      if (patch.direction !== undefined) found.direction = patch.direction;
      if (patch.grossProfit !== undefined) found.grossProfit = patch.grossProfit;
      if (patch.commission !== undefined) found.commission = patch.commission;
      if (patch.swap !== undefined) found.swap = patch.swap;
      if (patch.otherFees !== undefined) found.otherFees = patch.otherFees;
      if (patch.netProfit !== undefined) found.netProfit = patch.netProfit;
      if (patch.initialRiskAmount !== undefined) found.initialRiskAmount = patch.initialRiskAmount;
      if (patch.realizedRMultiple !== undefined) found.realizedRMultiple = patch.realizedRMultiple;
      if (patch.closedAt !== undefined) found.closedAt = patch.closedAt ? patch.closedAt.toISOString() : null;
    }
    found.updatedAt = new Date().toISOString();
    return { ...found, tags: [...found.tags] };
  }

  public async archiveEntry(id: string, userId: string): Promise<boolean> {
    const found = this.entries.get(id);
    if (!found || found.userId !== userId || found.status === JournalEntryStatus.ARCHIVED) return false;
    found.status = JournalEntryStatus.ARCHIVED;
    found.updatedAt = new Date().toISOString();
    return true;
  }

  public async hasExternalTrade(userId: string, provider: string, externalTradeId: string): Promise<boolean> {
    return this.extIndex.has(`${userId}:${provider}:${externalTradeId}`);
  }

  public async createImportJob(input: {
    userId: string;
    brokerAccountId?: string | null;
    idempotencyKey: string;
    timezone: string;
    accountCurrency: string;
    rows: ParsedCsvImportRow[];
  }): Promise<{ job: JournalImportJobDto; existing: boolean }> {
    const idemKey = `${input.userId}:${input.idempotencyKey}`;
    const existingId = this.jobIdem.get(idemKey);
    if (existingId) {
      return { job: { ...this.jobs.get(existingId)!.job }, existing: true };
    }
    const now = new Date().toISOString();
    const errorRows = input.rows.filter((r) => Boolean(r.error));
    const dupRows = input.rows.filter((r) => !r.error && r.isDuplicate);
    const validRows = input.rows.filter((r) => !r.error && !r.isDuplicate);
    const job: JournalImportJobDto = {
      id: randomUUID(),
      userId: input.userId,
      brokerAccountId: input.brokerAccountId ?? null,
      idempotencyKey: input.idempotencyKey,
      source: JournalEntrySource.CSV_IMPORT,
      timezone: input.timezone,
      accountCurrency: input.accountCurrency.toUpperCase(),
      status: JournalImportStatus.PREVIEWED,
      totalRows: input.rows.length,
      validRows: validRows.length,
      duplicateRows: dupRows.length,
      errorRows: errorRows.length,
      importedRows: 0,
      errorReport: errorRows.map((r) => ({ rowNumber: r.rowNumber, message: r.error! })),
      confirmedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, { job, rows: input.rows });
    this.jobIdem.set(idemKey, job.id);
    return { job: { ...job }, existing: false };
  }

  public async getImportJobForUser(
    id: string,
    userId: string,
  ): Promise<{ job: JournalImportJobDto; rows: ParsedCsvImportRow[] } | null> {
    const found = this.jobs.get(id);
    if (!found || found.job.userId !== userId) return null;
    return { job: { ...found.job }, rows: found.rows };
  }

  public async updateImportJobStatus(
    id: string,
    userId: string,
    patch: { status: JournalImportStatus; importedRows: number; confirmedAt?: Date; completedAt?: Date },
  ): Promise<JournalImportJobDto | null> {
    const found = this.jobs.get(id);
    if (!found || found.job.userId !== userId) return null;
    found.job.status = patch.status;
    found.job.importedRows = patch.importedRows;
    if (patch.confirmedAt) found.job.confirmedAt = patch.confirmedAt.toISOString();
    if (patch.completedAt) found.job.completedAt = patch.completedAt.toISOString();
    found.job.updatedAt = new Date().toISOString();
    return { ...found.job };
  }

  private filterEntries(filter: JournalQueryFilter): JournalEntryDto[] {
    return Array.from(this.entries.values()).filter((e) => {
      if (e.userId !== filter.userId || e.status === JournalEntryStatus.ARCHIVED) return false;
      if (filter.brokerAccountId && e.brokerAccountId !== filter.brokerAccountId) return false;
      if (filter.symbol && (e.symbol ?? '').toUpperCase() !== filter.symbol.toUpperCase()) return false;
      if (filter.strategyId && e.strategyId !== filter.strategyId) return false;
      if (filter.direction && e.direction !== filter.direction) return false;
      if (filter.source && e.source !== filter.source) return false;
      if (filter.currency && e.accountCurrency.toUpperCase() !== filter.currency.toUpperCase()) return false;
      const refTime = new Date(e.closedAt ?? e.entryDate).getTime();
      if (filter.from && refTime < filter.from.getTime()) return false;
      if (filter.to && refTime > filter.to.getTime()) return false;
      if (filter.outcome && e.netProfit !== null) {
        const net = new Decimal(e.netProfit);
        if (filter.outcome === 'WIN' && !net.gt(0)) return false;
        if (filter.outcome === 'LOSS' && !net.lt(0)) return false;
        if (filter.outcome === 'BREAKEVEN' && !net.isZero()) return false;
      }
      return true;
    });
  }
}
