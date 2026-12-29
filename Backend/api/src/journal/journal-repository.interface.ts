import {
  JournalEntryDto,
  JournalEntrySource,
  JournalEntryStatus,
  JournalImportJobDto,
  JournalImportStatus,
  JournalTradeDirection,
} from '@bui-help/shared-types';

export const JOURNAL_REPOSITORY = Symbol('JOURNAL_REPOSITORY');

export interface CreateJournalEntryInput {
  userId: string;
  brokerAccountId?: string | null;
  source: JournalEntrySource;
  provider?: string | null;
  externalTradeId?: string | null;
  symbol?: string | null;
  direction?: JournalTradeDirection | null;
  volume?: string | null;
  entryPrice?: string | null;
  exitPrice?: string | null;
  stopLoss?: string | null;
  takeProfit?: string | null;
  openedAt?: Date | null;
  closedAt?: Date | null;
  grossProfit?: string | null;
  commission?: string | null;
  swap?: string | null;
  otherFees?: string | null;
  netProfit?: string | null;
  accountCurrency: string;
  initialRiskAmount?: string | null;
  plannedRiskReward?: string | null;
  realizedRMultiple?: string | null;
  strategyId?: string | null;
  entryDate: Date;
  title: string;
  notes: string;
  emotion?: string | null;
  mistakeCategory?: string | null;
  setup?: string | null;
  tags?: string[];
  isSimulated: boolean;
  importJobId?: string | null;
}

export interface UpdateJournalEntryInput {
  title?: string;
  notes?: string;
  emotion?: string | null;
  mistakeCategory?: string | null;
  setup?: string | null;
  tags?: string[];
  strategyId?: string | null;
  // Financial fields only updated for MANUAL entries (imported broker fields are immutable!)
  symbol?: string | null;
  direction?: JournalTradeDirection | null;
  grossProfit?: string | null;
  commission?: string | null;
  swap?: string | null;
  otherFees?: string | null;
  netProfit?: string | null;
  initialRiskAmount?: string | null;
  realizedRMultiple?: string | null;
  closedAt?: Date | null;
}

export interface JournalQueryFilter {
  userId: string;
  brokerAccountId?: string;
  symbol?: string;
  strategyId?: string;
  direction?: JournalTradeDirection;
  source?: JournalEntrySource;
  outcome?: 'WIN' | 'LOSS' | 'BREAKEVEN';
  from?: Date;
  to?: Date;
  currency?: string;
  page: number;
  limit: number;
}

export interface ParsedCsvImportRow {
  rowNumber: number;
  externalTradeId: string | null;
  symbol: string;
  direction: JournalTradeDirection;
  volume: string | null;
  entryPrice: string | null;
  exitPrice: string | null;
  grossProfit: string | null;
  commission: string | null;
  swap: string | null;
  otherFees: string | null;
  netProfit: string | null;
  initialRiskAmount: string | null;
  openedAt: string | null;
  closedAt: string;
  strategyId: string | null;
  notes: string;
  isDuplicate: boolean;
  error?: string;
}

export interface JournalRepository {
  createEntry(input: CreateJournalEntryInput): Promise<{ entry: JournalEntryDto; duplicate: boolean }>;
  listEntries(filter: JournalQueryFilter): Promise<{ items: JournalEntryDto[]; total: number }>;
  listClosedForAnalytics(filter: Omit<JournalQueryFilter, 'page' | 'limit' | 'outcome'>): Promise<JournalEntryDto[]>;
  findByIdForUser(id: string, userId: string): Promise<JournalEntryDto | null>;
  updateEntry(id: string, userId: string, patch: UpdateJournalEntryInput): Promise<JournalEntryDto | null>;
  archiveEntry(id: string, userId: string): Promise<boolean>;
  hasExternalTrade(userId: string, provider: string, externalTradeId: string): Promise<boolean>;
  createImportJob(input: {
    userId: string;
    brokerAccountId?: string | null;
    idempotencyKey: string;
    timezone: string;
    accountCurrency: string;
    rows: ParsedCsvImportRow[];
  }): Promise<{ job: JournalImportJobDto; existing: boolean }>;
  getImportJobForUser(id: string, userId: string): Promise<{ job: JournalImportJobDto; rows: ParsedCsvImportRow[] } | null>;
  updateImportJobStatus(
    id: string,
    userId: string,
    patch: { status: JournalImportStatus; importedRows: number; confirmedAt?: Date; completedAt?: Date },
  ): Promise<JournalImportJobDto | null>;
}

export function isClosedJournalEntry(entry: JournalEntryDto): boolean {
  return entry.status === JournalEntryStatus.CLOSED && entry.closedAt !== null;
}
