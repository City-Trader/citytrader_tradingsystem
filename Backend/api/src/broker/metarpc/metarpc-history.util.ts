import { JournalEntrySource, JournalTradeDirection } from '@bui-help/shared-types';
import { normalizeTradeNetProfit } from '@bui-help/trading-core';
import Decimal from 'decimal.js';
import { MetaRpcHistoryDeal, MetaRpcHistoryPosition } from './metarpc-client.interface';
import { normalizeMetaRpcUtcSec } from './metarpc-time.util';

export type HistoryFilterBasis = 'OPEN_TIME' | 'CLOSE_TIME';

export interface OverlappingWindow {
  queryFromUtc: Date;
  queryToUtc: Date;
  requestedFromUtc: Date;
  requestedToUtc: Date;
  filterBasis: HistoryFilterBasis;
  overlapDaysApplied: number;
}

export interface NormalizedBrokerJournalRecord {
  externalTradeId: string;
  provider: 'METARPC';
  source: JournalEntrySource.AUTHORIZED_BROKER_HISTORY;
  symbol: string;
  direction: JournalTradeDirection;
  volume: string;
  entryPrice: string;
  exitPrice: string;
  stopLoss: string | null;
  takeProfit: string | null;
  openedAtUtc: string;
  closedAtUtc: string;
  grossProfit: string;
  commission: string;
  swap: string;
  otherFees: string;
  netProfit: string;
  accountCurrency: string;
  isSimulated: false;
  comment: string | null;
}

export interface NormalizeHistoryResult {
  records: NormalizedBrokerJournalRecord[];
  skippedBalanceDeals: number;
  skippedInvalidTimestamps: number;
  deduplicatedCount: number;
}

const MS_PER_DAY = 86_400_000;

/**
 * MetaRPC `PositionsHistory` filters on position OPEN time rather than CLOSE time.
 * Expanding the query start backward safely captures trades opened before the requested
 * close-date window while bounding max lookback days.
 */
export function buildOverlappingHistoryWindow(input: {
  requestedFromUtc: Date;
  requestedToUtc: Date;
  filterBasis: HistoryFilterBasis;
  maxLookbackDays: number;
  openTimeOverlapDays?: number;
}): OverlappingWindow {
  const safeMaxDays = Math.max(1, Math.min(Math.trunc(input.maxLookbackDays), 365));
  const overlapDays =
    input.filterBasis === 'OPEN_TIME'
      ? Math.max(1, Math.min(Math.trunc(input.openTimeOverlapDays ?? 30), safeMaxDays))
      : 0;

  const earliestAllowedMs = input.requestedToUtc.getTime() - safeMaxDays * MS_PER_DAY;
  const expandedFromMs = input.requestedFromUtc.getTime() - overlapDays * MS_PER_DAY;
  const clampedFromMs = Math.max(earliestAllowedMs, expandedFromMs);

  return {
    queryFromUtc: new Date(clampedFromMs),
    queryToUtc: new Date(input.requestedToUtc.getTime()),
    requestedFromUtc: new Date(input.requestedFromUtc.getTime()),
    requestedToUtc: new Date(input.requestedToUtc.getTime()),
    filterBasis: input.filterBasis,
    overlapDaysApplied: overlapDays,
  };
}

export function buildMetaRpcExternalTradeId(
  brokerServer: string,
  login: string | number,
  kind: 'pos' | 'deal',
  ticket: string,
): string {
  return `metarpc:${brokerServer.trim().toLowerCase()}:${String(login).trim()}:${kind}:${ticket.trim()}`;
}

/**
 * Normalizes closed MT5 positions into immutable journal import candidates:
 *  - Filters by requested closing window AFTER fetching overlapping open-time range.
 *  - Uses stable provider trade identifiers for idempotent re-sync / deduplication.
 *  - Preserves original gross profit, commission, swap, and fee without double deduction
 *    (reuses `normalizeTradeNetProfit` from `@bui-help/trading-core`).
 *  - Never fabricates timestamps when explicit UTC fields are missing across DST boundaries.
 */
export function normalizeMetaRpcClosedPositions(input: {
  positions: MetaRpcHistoryPosition[];
  deals?: MetaRpcHistoryDeal[];
  brokerServer: string;
  login: string | number;
  accountCurrency: string;
  requestedFromUtc: Date;
  requestedToUtc: Date;
  existingExternalIds?: ReadonlySet<string>;
}): NormalizeHistoryResult {
  const seen = new Set<string>(input.existingExternalIds ?? []);
  const records: NormalizedBrokerJournalRecord[] = [];
  let skippedInvalidTimestamps = 0;
  let deduplicatedCount = 0;
  const skippedBalanceDeals = (input.deals ?? []).filter((d) => d.type === 2).length;

  const fromMs = input.requestedFromUtc.getTime();
  const toMs = input.requestedToUtc.getTime();

  for (const pos of input.positions) {
    const openTs = normalizeMetaRpcUtcSec({
      explicitUtcSec: pos.openTimeUtc,
      serverLocalSec: pos.openTime,
    });
    const closeTs = normalizeMetaRpcUtcSec({
      explicitUtcSec: pos.closeTimeUtc,
      serverLocalSec: pos.closeTime,
    });
    if (!openTs.ok || !closeTs.ok || closeTs.utcMs === undefined || openTs.utcMs === undefined) {
      skippedInvalidTimestamps += 1;
      continue;
    }

    // Filter strictly to the requested CLOSE-time window after overlapping open-time fetch.
    if (closeTs.utcMs < fromMs || closeTs.utcMs > toMs) {
      continue;
    }

    const externalTradeId = buildMetaRpcExternalTradeId(
      input.brokerServer,
      input.login,
      'pos',
      pos.ticket,
    );
    if (seen.has(externalTradeId)) {
      deduplicatedCount += 1;
      continue;
    }
    seen.add(externalTradeId);

    const grossProfit = new Decimal(pos.profit).toFixed(4);
    const commission = new Decimal(pos.commission).toFixed(4);
    const swap = new Decimal(pos.swap).toFixed(4);
    const otherFees = new Decimal(pos.fee).toFixed(4);

    // Reuse Phase 6 pure net-profit normalization so fees are deducted exactly once.
    const norm = normalizeTradeNetProfit({
      id: externalTradeId,
      symbol: pos.symbol.trim().toUpperCase(),
      direction: pos.type === 1 ? 'SELL' : 'BUY',
      strategyId: null,
      source: JournalEntrySource.AUTHORIZED_BROKER_HISTORY,
      accountCurrency: input.accountCurrency.toUpperCase(),
      isSimulated: false,
      closedAt: new Date(closeTs.utcMs).toISOString(),
      grossProfit,
      commission,
      swap,
      otherFees,
      netProfit: null,
      initialRiskAmount: null,
    });

    records.push({
      externalTradeId,
      provider: 'METARPC',
      source: JournalEntrySource.AUTHORIZED_BROKER_HISTORY,
      symbol: pos.symbol.trim().toUpperCase(),
      direction: pos.type === 1 ? JournalTradeDirection.SELL : JournalTradeDirection.BUY,
      volume: new Decimal(pos.volume).toFixed(4),
      entryPrice: new Decimal(pos.openPrice).toFixed(8),
      exitPrice: new Decimal(pos.closePrice).toFixed(8),
      stopLoss: pos.stopLoss > 0 ? new Decimal(pos.stopLoss).toFixed(8) : null,
      takeProfit: pos.takeProfit > 0 ? new Decimal(pos.takeProfit).toFixed(8) : null,
      openedAtUtc: new Date(openTs.utcMs).toISOString(),
      closedAtUtc: new Date(closeTs.utcMs).toISOString(),
      grossProfit,
      commission,
      swap,
      otherFees,
      netProfit: norm.netProfit.toFixed(4),
      accountCurrency: input.accountCurrency.toUpperCase(),
      isSimulated: false,
      comment: pos.comment,
    });
  }

  return {
    records,
    skippedBalanceDeals,
    skippedInvalidTimestamps,
    deduplicatedCount,
  };
}
