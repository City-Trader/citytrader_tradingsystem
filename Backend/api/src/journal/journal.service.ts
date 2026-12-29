import {
  AuditOutcome,
  ErrorCode,
  JournalEntryDto,
  JournalEntrySource,
  JournalImportJobDto,
  JournalImportStatus,
  JournalTradeDirection,
  MarketDataProviderType,
} from '@bui-help/shared-types';
import { normalizeTradeNetProfit, sanitizeCsvCell } from '@bui-help/trading-core';
import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import Decimal from 'decimal.js';
import { AccountsService } from '../accounts/accounts.service';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import {
  TRADING_ACCOUNT_PROVIDER,
  TradingAccountProvider,
} from '../broker/interfaces/trading-account-provider.interface';
import { MetaRpcTradingAccountProvider } from '../broker/providers/metarpc-trading-account.provider';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import {
  JOURNAL_REPOSITORY,
  JournalQueryFilter,
  JournalRepository,
  ParsedCsvImportRow,
  UpdateJournalEntryInput,
} from './journal-repository.interface';

export const JOURNAL_MUTATED_CHANNEL = 'journal:mutated';

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function validDec(raw: string | null | undefined): string | null {
  if (!raw || raw.trim() === '') return null;
  try {
    const d = new Decimal(raw.trim());
    return d.isFinite() ? d.toString() : null;
  } catch {
    return null;
  }
}

@Injectable()
export class JournalService {
  constructor(
    private readonly config: AppConfigService,
    @Inject(JOURNAL_REPOSITORY) private readonly repo: JournalRepository,
    private readonly accounts: AccountsService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    private readonly audit: AuditService,
    @Optional()
    @Inject(TRADING_ACCOUNT_PROVIDER)
    private readonly tradingAccountProvider?: TradingAccountProvider,
  ) {}

  public async createManual(
    principal: AuthenticatedPrincipal,
    input: {
      brokerAccountId?: string;
      symbol?: string;
      direction?: JournalTradeDirection;
      volume?: string;
      entryPrice?: string;
      exitPrice?: string;
      stopLoss?: string;
      takeProfit?: string;
      openedAt?: string;
      closedAt?: string;
      grossProfit?: string;
      commission?: string;
      swap?: string;
      otherFees?: string;
      netProfit?: string;
      accountCurrency?: string;
      initialRiskAmount?: string;
      plannedRiskReward?: string;
      strategyId?: string;
      entryDate?: string;
      title: string;
      notes: string;
      emotion?: string;
      mistakeCategory?: string;
      setup?: string;
      tags?: string[];
    },
  ): Promise<JournalEntryDto> {
    if (input.brokerAccountId) {
      // Strictly enforces ownership (throws 404 if account belongs to another user!)
      await this.accounts.getOwned(input.brokerAccountId, principal.userId);
    }

    const normNet = normalizeTradeNetProfit({
      id: 'manual',
      symbol: input.symbol ?? null,
      direction: input.direction ?? null,
      strategyId: input.strategyId ?? null,
      source: JournalEntrySource.MANUAL,
      accountCurrency: input.accountCurrency ?? 'USD',
      isSimulated: false,
      closedAt: input.closedAt ?? input.entryDate ?? new Date().toISOString(),
      grossProfit: input.grossProfit ?? null,
      commission: input.commission ?? null,
      swap: input.swap ?? null,
      otherFees: input.otherFees ?? null,
      netProfit: input.netProfit ?? null,
      initialRiskAmount: input.initialRiskAmount ?? null,
    });

    const netValue =
      input.netProfit !== undefined || input.grossProfit !== undefined
        ? normNet.netProfit.toFixed(4)
        : null;
    const initRisk = validDec(input.initialRiskAmount);
    const realizedR =
      netValue !== null && initRisk && new Decimal(initRisk).gt(0)
        ? new Decimal(netValue).div(new Decimal(initRisk)).toFixed(4)
        : null;

    const closedDate = input.closedAt ? new Date(input.closedAt) : null;
    const entryDate = input.entryDate ? new Date(input.entryDate) : closedDate ?? new Date();

    const { entry } = await this.repo.createEntry({
      userId: principal.userId,
      brokerAccountId: input.brokerAccountId ?? null,
      source: JournalEntrySource.MANUAL,
      symbol: input.symbol ?? null,
      direction: input.direction ?? null,
      volume: validDec(input.volume),
      entryPrice: validDec(input.entryPrice),
      exitPrice: validDec(input.exitPrice),
      stopLoss: validDec(input.stopLoss),
      takeProfit: validDec(input.takeProfit),
      openedAt: input.openedAt ? new Date(input.openedAt) : null,
      closedAt: closedDate,
      grossProfit: validDec(input.grossProfit),
      commission: validDec(input.commission),
      swap: validDec(input.swap),
      otherFees: validDec(input.otherFees),
      netProfit: netValue,
      accountCurrency: (input.accountCurrency ?? 'USD').toUpperCase(),
      initialRiskAmount: initRisk,
      plannedRiskReward: validDec(input.plannedRiskReward),
      realizedRMultiple: realizedR,
      strategyId: input.strategyId ?? null,
      entryDate,
      title: input.title.trim(),
      notes: input.notes,
      emotion: input.emotion ?? null,
      mistakeCategory: input.mistakeCategory ?? null,
      setup: input.setup ?? null,
      tags: input.tags ?? [],
      isSimulated: false,
    });
    await this.notifyJournalMutated(principal.userId);
    return entry;
  }

  public async list(filter: JournalQueryFilter) {
    return this.repo.listEntries(filter);
  }

  public async listClosedForAnalytics(
    filter: Omit<JournalQueryFilter, 'page' | 'limit' | 'outcome'>,
  ) {
    return this.repo.listClosedForAnalytics(filter);
  }

  public async getById(id: string, userId: string): Promise<JournalEntryDto> {
    const found = await this.repo.findByIdForUser(id, userId);
    if (!found) {
      throw new AppException(ErrorCode.JOURNAL_ENTRY_NOT_FOUND, 'Journal entry not found.', HttpStatus.NOT_FOUND);
    }
    return found;
  }

  public async update(
    id: string,
    userId: string,
    patch: UpdateJournalEntryInput,
  ): Promise<JournalEntryDto> {
    const updated = await this.repo.updateEntry(id, userId, patch);
    if (!updated) {
      throw new AppException(ErrorCode.JOURNAL_ENTRY_NOT_FOUND, 'Journal entry not found.', HttpStatus.NOT_FOUND);
    }
    await this.notifyJournalMutated(userId);
    return updated;
  }

  public async archive(id: string, userId: string): Promise<{ archived: true; id: string }> {
    const ok = await this.repo.archiveEntry(id, userId);
    if (!ok) {
      throw new AppException(ErrorCode.JOURNAL_ENTRY_NOT_FOUND, 'Journal entry not found.', HttpStatus.NOT_FOUND);
    }
    await this.notifyJournalMutated(userId);
    return { archived: true, id };
  }

  public async previewCsvImport(
    principal: AuthenticatedPrincipal,
    input: {
      csvContent: string;
      idempotencyKey: string;
      timezone: string;
      accountCurrency: string;
      brokerAccountId?: string;
    },
  ): Promise<JournalImportJobDto> {
    if (input.brokerAccountId) {
      await this.accounts.getOwned(input.brokerAccountId, principal.userId);
    }

    const byteLen = Buffer.byteLength(input.csvContent, 'utf8');
    if (byteLen === 0 || byteLen > this.config.journalCsvMaxBytes) {
      throw new AppException(
        ErrorCode.JOURNAL_IMPORT_INVALID,
        `CSV payload must be between 1 and ${this.config.journalCsvMaxBytes} bytes.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const lines = input.csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2) {
      throw new AppException(
        ErrorCode.JOURNAL_IMPORT_INVALID,
        'CSV must include a header row and at least one trade row.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const dataLines = lines.slice(1);
    if (dataLines.length > this.config.journalCsvMaxRows) {
      throw new AppException(
        ErrorCode.JOURNAL_IMPORT_INVALID,
        `CSV row count exceeds maximum limit (${this.config.journalCsvMaxRows}).`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
    const idx = (name: string) => header.indexOf(name.toLowerCase());
    for (const reqCol of ['symbol', 'direction', 'closedat']) {
      if (idx(reqCol) === -1) {
        throw new AppException(
          ErrorCode.JOURNAL_IMPORT_INVALID,
          `Missing required CSV column "${reqCol}".`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const seenInFile = new Set<string>();
    const rows: ParsedCsvImportRow[] = [];

    for (let i = 0; i < dataLines.length; i += 1) {
      const cols = parseCsvLine(dataLines[i]);
      const get = (col: string) => {
        const p = idx(col);
        return p >= 0 ? cols[p] ?? '' : '';
      };

      const rowNumber = i + 2;
      const symbol = get('symbol').toUpperCase();
      const rawDir = get('direction').toUpperCase();
      const rawClosed = get('closedat');
      const externalTradeId = get('externaltradeid') || null;
      const parsedClosed = new Date(rawClosed);

      let error: string | undefined;
      if (!symbol) error = 'symbol is required';
      else if (rawDir !== 'BUY' && rawDir !== 'SELL') error = 'direction must be BUY or SELL';
      else if (Number.isNaN(parsedClosed.getTime())) error = 'closedAt must be a valid ISO timestamp';

      let isDuplicate = false;
      if (!error && externalTradeId) {
        if (seenInFile.has(externalTradeId)) {
          isDuplicate = true;
        } else {
          seenInFile.add(externalTradeId);
          isDuplicate = await this.repo.hasExternalTrade(principal.userId, 'CSV_IMPORT', externalTradeId);
        }
      }

      const rawGross = get('grossprofit');
      const rawNet = get('netprofit');
      const grossProfit = validDec(rawGross);
      const netProfit = validDec(rawNet);
      if (!error && rawGross && !grossProfit) error = 'Invalid decimal grossProfit';
      if (!error && rawNet && !netProfit) error = 'Invalid decimal netProfit';

      rows.push({
        rowNumber,
        externalTradeId,
        symbol,
        direction: (rawDir === 'SELL' ? 'SELL' : 'BUY') as JournalTradeDirection,
        volume: validDec(get('volume')),
        entryPrice: validDec(get('entryprice')),
        exitPrice: validDec(get('exitprice')),
        grossProfit,
        commission: validDec(get('commission')),
        swap: validDec(get('swap')),
        otherFees: validDec(get('otherfees')),
        netProfit,
        initialRiskAmount: validDec(get('initialriskamount')),
        openedAt: get('openedat') && !Number.isNaN(new Date(get('openedat')).getTime())
          ? new Date(get('openedat')).toISOString()
          : null,
        closedAt: Number.isNaN(parsedClosed.getTime()) ? new Date().toISOString() : parsedClosed.toISOString(),
        strategyId: get('strategyid') || null,
        notes: get('notes') || 'Imported from CSV',
        isDuplicate,
        error,
      });
    }

    const { job } = await this.repo.createImportJob({
      userId: principal.userId,
      brokerAccountId: input.brokerAccountId ?? null,
      idempotencyKey: input.idempotencyKey,
      timezone: input.timezone,
      accountCurrency: input.accountCurrency,
      rows,
    });
    return job;
  }

  public async confirmCsvImport(
    principal: AuthenticatedPrincipal,
    jobId: string,
    correlationId: string,
  ): Promise<JournalImportJobDto> {
    const found = await this.repo.getImportJobForUser(jobId, principal.userId);
    if (!found) {
      throw new AppException(ErrorCode.JOURNAL_IMPORT_NOT_FOUND, 'Import job not found.', HttpStatus.NOT_FOUND);
    }
    if (found.job.status === JournalImportStatus.COMPLETED || found.job.status === JournalImportStatus.PARTIAL_FAILURE) {
      return found.job;
    }

    let imported = 0;
    for (const row of found.rows) {
      if (row.error || row.isDuplicate) continue;
      const norm = normalizeTradeNetProfit({
        id: row.externalTradeId ?? `row-${row.rowNumber}`,
        symbol: row.symbol,
        direction: row.direction,
        strategyId: row.strategyId,
        source: JournalEntrySource.CSV_IMPORT,
        accountCurrency: found.job.accountCurrency,
        isSimulated: false,
        closedAt: row.closedAt,
        grossProfit: row.grossProfit,
        commission: row.commission,
        swap: row.swap,
        otherFees: row.otherFees,
        netProfit: row.netProfit,
        initialRiskAmount: row.initialRiskAmount,
      });
      const netStr = row.netProfit !== null || row.grossProfit !== null ? norm.netProfit.toFixed(4) : null;
      const initRisk = validDec(row.initialRiskAmount);
      const rMult =
        netStr !== null && initRisk && new Decimal(initRisk).gt(0)
          ? new Decimal(netStr).div(new Decimal(initRisk)).toFixed(4)
          : null;

      const { duplicate } = await this.repo.createEntry({
        userId: principal.userId,
        brokerAccountId: found.job.brokerAccountId,
        source: JournalEntrySource.CSV_IMPORT,
        provider: 'CSV_IMPORT',
        externalTradeId: row.externalTradeId,
        symbol: row.symbol,
        direction: row.direction,
        volume: row.volume,
        entryPrice: row.entryPrice,
        exitPrice: row.exitPrice,
        openedAt: row.openedAt ? new Date(row.openedAt) : null,
        closedAt: new Date(row.closedAt),
        grossProfit: row.grossProfit,
        commission: row.commission,
        swap: row.swap,
        otherFees: row.otherFees,
        netProfit: netStr,
        accountCurrency: found.job.accountCurrency,
        initialRiskAmount: initRisk,
        realizedRMultiple: rMult,
        strategyId: row.strategyId,
        entryDate: new Date(row.closedAt),
        title: `${row.symbol} ${row.direction}`,
        notes: row.notes,
        isSimulated: false,
        importJobId: found.job.id,
      });
      if (!duplicate) imported += 1;
    }

    const finalStatus =
      found.job.errorRows > 0 ? JournalImportStatus.PARTIAL_FAILURE : JournalImportStatus.COMPLETED;
    const updated = await this.repo.updateImportJobStatus(found.job.id, principal.userId, {
      status: finalStatus,
      importedRows: imported,
      confirmedAt: new Date(),
      completedAt: new Date(),
    });
    await this.notifyJournalMutated(principal.userId);
    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'JOURNAL_IMPORT_CONFIRMED',
      resourceType: 'JOURNAL_IMPORT',
      resourceId: found.job.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { importedRows: imported, duplicateRows: found.job.duplicateRows, errorRows: found.job.errorRows },
    });
    return updated ?? found.job;
  }

  public async getImportJob(jobId: string, userId: string): Promise<JournalImportJobDto> {
    const found = await this.repo.getImportJobForUser(jobId, userId);
    if (!found) {
      throw new AppException(ErrorCode.JOURNAL_IMPORT_NOT_FOUND, 'Import job not found.', HttpStatus.NOT_FOUND);
    }
    return found.job;
  }

  public async exportCsv(userId: string): Promise<string> {
    const { items } = await this.repo.listEntries({ userId, page: 1, limit: 5000 });
    const header = [
      'id',
      'source',
      'externalTradeId',
      'symbol',
      'direction',
      'volume',
      'entryPrice',
      'exitPrice',
      'grossProfit',
      'commission',
      'swap',
      'otherFees',
      'netProfit',
      'accountCurrency',
      'initialRiskAmount',
      'realizedRMultiple',
      'closedAt',
      'title',
      'notes',
    ].join(',');
    const rows = items.map((e) =>
      [
        e.id,
        e.source,
        e.externalTradeId,
        e.symbol,
        e.direction,
        e.volume,
        e.entryPrice,
        e.exitPrice,
        e.grossProfit,
        e.commission,
        e.swap,
        e.otherFees,
        e.netProfit,
        e.accountCurrency,
        e.initialRiskAmount,
        e.realizedRMultiple,
        e.closedAt,
        e.title,
        e.notes,
      ]
        .map(sanitizeCsvCell)
        .join(','),
    );
    return [header, ...rows].join('\n');
  }

  public async importBrokerHistory(
    principal: AuthenticatedPrincipal,
    input: { brokerAccountId?: string; fromUtc?: string; toUtc?: string } = {},
    correlationId = 'unknown',
  ): Promise<{
    status: 'EMPTY_HISTORY' | 'COMPLETED';
    provider: MarketDataProviderType;
    brokerServer: string;
    accountCurrency: string;
    totalPositionsFetched: number;
    totalDealsFetched: number;
    importedCount: number;
    deduplicatedCount: number;
    skippedBalanceDeals: number;
    skippedInvalidTimestamps: number;
  }> {
    if (
      !this.tradingAccountProvider ||
      this.tradingAccountProvider.providerType !== MarketDataProviderType.METARPC ||
      !(this.tradingAccountProvider instanceof MetaRpcTradingAccountProvider)
    ) {
      this.assertBrokerHistoryUnavailable();
    }

    if (input.brokerAccountId) {
      const owned = await this.accounts.getOwned(input.brokerAccountId, principal.userId);
      if (owned.provider !== MarketDataProviderType.METARPC) {
        this.assertBrokerHistoryUnavailable();
      }
    }

    const fromUtc = input.fromUtc ? new Date(input.fromUtc) : undefined;
    const toUtc = input.toUtc ? new Date(input.toUtc) : undefined;
    const normalized = await this.tradingAccountProvider.getNormalizedClosedHistory({
      fromUtc,
      toUtc,
    });

    let importedCount = 0;
    let deduplicatedCount = normalized.deduplicatedCount;
    for (const rec of normalized.records) {
      const initCheck = await this.repo.hasExternalTrade(
        principal.userId,
        rec.provider,
        rec.externalTradeId,
      );
      if (initCheck) {
        deduplicatedCount += 1;
        continue;
      }

      const { duplicate } = await this.repo.createEntry({
        userId: principal.userId,
        brokerAccountId: input.brokerAccountId ?? null,
        source: JournalEntrySource.AUTHORIZED_BROKER_HISTORY,
        provider: rec.provider,
        externalTradeId: rec.externalTradeId,
        symbol: rec.symbol,
        direction: rec.direction,
        volume: rec.volume,
        entryPrice: rec.entryPrice,
        exitPrice: rec.exitPrice,
        stopLoss: rec.stopLoss,
        takeProfit: rec.takeProfit,
        openedAt: new Date(rec.openedAtUtc),
        closedAt: new Date(rec.closedAtUtc),
        grossProfit: rec.grossProfit,
        commission: rec.commission,
        swap: rec.swap,
        otherFees: rec.otherFees,
        netProfit: rec.netProfit,
        accountCurrency: rec.accountCurrency,
        entryDate: new Date(rec.closedAtUtc),
        title: `${rec.symbol} ${rec.direction}`,
        notes: rec.comment ?? `Imported read-only from ${rec.provider} (${normalized.brokerServer})`,
        isSimulated: false,
      });
      if (duplicate) {
        deduplicatedCount += 1;
      } else {
        importedCount += 1;
      }
    }

    await this.notifyJournalMutated(principal.userId);
    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'JOURNAL_IMPORT_CONFIRMED',
      resourceType: 'JOURNAL_IMPORT',
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        provider: MarketDataProviderType.METARPC,
        brokerServer: normalized.brokerServer,
        importedCount,
        deduplicatedCount,
        skippedBalanceDeals: normalized.skippedBalanceDeals,
        skippedInvalidTimestamps: normalized.skippedInvalidTimestamps,
        totalPositionsFetched: normalized.totalPositionsFetched,
      },
    });

    return {
      status:
        importedCount === 0 && normalized.totalPositionsFetched === 0
          ? 'EMPTY_HISTORY'
          : 'COMPLETED',
      provider: MarketDataProviderType.METARPC,
      brokerServer: normalized.brokerServer,
      accountCurrency: normalized.accountCurrency,
      totalPositionsFetched: normalized.totalPositionsFetched,
      totalDealsFetched: normalized.totalDealsFetched,
      importedCount,
      deduplicatedCount,
      skippedBalanceDeals: normalized.skippedBalanceDeals,
      skippedInvalidTimestamps: normalized.skippedInvalidTimestamps,
    };
  }

  public assertBrokerHistoryUnavailable(): never {
    throw new AppException(
      ErrorCode.BROKER_HISTORY_NOT_AVAILABLE,
      'Authoritative read-only broker deal history is unavailable until an authorized provider is verified. Use MANUAL entries or CSV import.',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  private async notifyJournalMutated(userId: string): Promise<void> {
    try {
      await this.bus.publish(JOURNAL_MUTATED_CHANNEL, JSON.stringify({ userId }));
    } catch {
      // Analytics cache expires via TTL if bus unavailable.
    }
  }
}
