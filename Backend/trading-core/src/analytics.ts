import Decimal from 'decimal.js';
import { PHASE6_ANALYTICS_VERSION } from '@bui-help/shared-types';

/**
 * Pure deterministic closed-trade analytics engine.
 * ZERO imports from NestJS, Prisma, Redis, BullMQ, or HTTP clients.
 * Uses Decimal arithmetic throughout — never returns Infinity or NaN.
 */

export interface ClosedTradeInput {
  id: string;
  symbol: string | null;
  direction: 'BUY' | 'SELL' | null;
  strategyId: string | null;
  source: string;
  accountCurrency: string;
  isSimulated: boolean;
  closedAt: string; // ISO UTC timestamp
  /** Gross P&L before fees (null if provider supplies authoritative netProfit only). */
  grossProfit: string | null;
  commission: string | null;
  swap: string | null;
  otherFees: string | null;
  /**
   * Authoritative net profit from provider. When provided (non-null), fees are NOT deducted
   * a second time during analytics aggregation.
   */
  netProfit: string | null;
  /** Documented initial risk amount in accountCurrency (must be > 0 for R multiple). */
  initialRiskAmount: string | null;
  /** Optional trading session label (e.g. ASIA, LONDON, NEW_YORK). */
  sessionLabel?: string | null;
}

export interface AnalyticsOptions {
  targetCurrency?: string;
  /** Confirmed USD -> USC rate (default 100). */
  usdToUscRate?: string | number;
  /** Optional additional FX rates keyed as "FROM:TO", e.g. "EUR:USD". */
  fxRates?: Record<string, string | number>;
  /** Optional validated starting balance (excluding deposits/withdrawals) for balance drawdown. */
  startingBalance?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  asOf?: string;
}

export interface NormalizedTradeResult {
  id: string;
  closedAt: string;
  symbol: string;
  direction: 'BUY' | 'SELL' | 'UNKNOWN';
  strategyId: string;
  sessionLabel: string;
  source: string;
  isSimulated: boolean;
  currency: string;
  grossProfit: Decimal;
  commission: Decimal;
  swap: Decimal;
  otherFees: Decimal;
  netProfit: Decimal;
  realizedRMultiple: Decimal | null;
}

export interface PerformanceBucketDto {
  key: string;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRatePercent: string | null;
  netProfit: string;
  grossProfit: string;
  grossLoss: string;
  profitFactor: string | null;
  profitFactorReason: string | null;
}

export interface PnlCurvePointDto {
  tradeId: string;
  closedAt: string;
  tradeNetProfit: string;
  cumulativeNetProfit: string;
  peakCumulativeNetProfit: string;
  drawdownAmount: string;
  balanceAfter: string | null;
  balanceDrawdownPercent: string | null;
}

export interface AnalyticsOverviewDto {
  asOf: string;
  dateRange: { from: string | null; to: string | null };
  source: string;
  currency: string;
  mixedCurrenciesDetected: boolean;
  unconvertedCurrencies: string[];
  sampleSize: number;
  completeness: 'COMPLETE' | 'PARTIAL' | 'EMPTY';
  isSimulated: boolean;
  calculationVersion: string;
  totalClosedTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRatePercent: string | null;
  lossRatePercent: string | null;
  winRatePolicy: string;
  totalGrossProfit: string;
  totalGrossLoss: string;
  totalNetProfit: string;
  totalCommission: string;
  totalSwap: string;
  totalOtherFees: string;
  profitFactor: string | null;
  profitFactorReason: string | null;
  averageWinningTrade: string | null;
  averageLosingTrade: string | null;
  averageNetResult: string | null;
  averageRMultiple: string | null;
  rExpectancy: string | null;
  rSampleSize: number;
  monetaryExpectancy: string | null;
  maxRealizedPnlDrawdown: string;
  maxBalanceDrawdownAmount: string | null;
  maxBalanceDrawdownPercent: string | null;
  trueEquityDrawdown: null;
  equityDrawdownNote: string;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  disclaimer: string;
}

export interface FullAnalyticsResult {
  overview: AnalyticsOverviewDto;
  pnlCurve: PnlCurvePointDto[];
  drawdown: {
    currency: string;
    asOf: string;
    calculationVersion: string;
    maxRealizedPnlDrawdown: string;
    maxBalanceDrawdownAmount: string | null;
    maxBalanceDrawdownPercent: string | null;
    trueEquityDrawdown: null;
    equityDrawdownNote: string;
    points: PnlCurvePointDto[];
  };
  daily: PerformanceBucketDto[];
  weekly: PerformanceBucketDto[];
  monthly: PerformanceBucketDto[];
  symbols: PerformanceBucketDto[];
  strategies: PerformanceBucketDto[];
  directions: PerformanceBucketDto[];
  sessions: PerformanceBucketDto[];
}

const ZERO = new Decimal(0);
const HUNDRED = new Decimal(100);

function parseDec(val: string | number | null | undefined): Decimal | null {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  if (!trimmed) return null;
  try {
    const d = new Decimal(trimmed);
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

function fmt(val: Decimal, dp = 4): string {
  if (!val.isFinite()) return '0';
  return val.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toFixed(dp);
}

function fmtOpt(val: Decimal | null, dp = 4): string | null {
  if (!val || !val.isFinite()) return null;
  return fmt(val, dp);
}

/**
 * Converts an amount from `fromCurrency` to `toCurrency`.
 * Supports confirmed 1 USD = 100 USC (default) and explicit FX rates.
 * Returns null if conversion rate is unavailable (never guesses 1:1).
 */
export function convertCurrencyAmount(
  amount: Decimal,
  fromCurrency: string,
  toCurrency: string,
  usdToUscRate: Decimal = HUNDRED,
  fxRates?: Record<string, string | number>,
): Decimal | null {
  const from = fromCurrency.trim().toUpperCase();
  const to = toCurrency.trim().toUpperCase();
  if (from === to) return amount;
  if (from === 'USD' && to === 'USC') return amount.mul(usdToUscRate);
  if (from === 'USC' && to === 'USD') {
    if (usdToUscRate.lte(ZERO)) return null;
    return amount.div(usdToUscRate);
  }
  const direct = fxRates?.[`${from}:${to}`];
  const directDec = parseDec(direct);
  if (directDec && directDec.gt(ZERO)) return amount.mul(directDec);
  const inverse = fxRates?.[`${to}:${from}`];
  const inverseDec = parseDec(inverse);
  if (inverseDec && inverseDec.gt(ZERO)) return amount.div(inverseDec);
  return null;
}

/**
 * Normalizes sign conventions and avoids double-counting fees:
 * - Fees are normalized to non-positive cost impact only when computing net from gross.
 * - If authoritative `netProfit` is supplied, it is preserved verbatim and fees are NOT deducted again.
 */
export function normalizeTradeNetProfit(trade: ClosedTradeInput): {
  grossProfit: Decimal;
  commission: Decimal;
  swap: Decimal;
  otherFees: Decimal;
  netProfit: Decimal;
} {
  const commission = parseDec(trade.commission) ?? ZERO;
  const swap = parseDec(trade.swap) ?? ZERO;
  const otherFees = parseDec(trade.otherFees) ?? ZERO;
  const rawGross = parseDec(trade.grossProfit);
  const rawNet = parseDec(trade.netProfit);

  if (rawNet !== null) {
    // Authoritative net profit already includes costs — do NOT deduct fees a second time.
    const gross = rawGross ?? rawNet.minus(commission).minus(swap).minus(otherFees);
    return { grossProfit: gross, commission, swap, otherFees, netProfit: rawNet };
  }

  const gross = rawGross ?? ZERO;
  // Standard broker sign convention: commissions/fees are negative when charged; swap can be +/-.
  // If a CSV gives positive commission/otherFees costs, leave caller explicit or normalize?
  // Here: commission & otherFees are additive signed values (negative = cost).
  const net = gross.plus(commission).plus(swap).plus(otherFees);
  return { grossProfit: gross, commission, swap, otherFees, netProfit: net };
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) in exported CSV cells.
 */
export function sanitizeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Computes ISO week label (YYYY-Www) in UTC deterministically.
 */
function utcIsoWeekKey(iso: string): string {
  const d = new Date(iso);
  const tmp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((tmp.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function deriveSessionLabel(iso: string, explicit?: string | null): string {
  if (explicit && explicit.trim()) return explicit.trim().toUpperCase();
  const h = new Date(iso).getUTCHours();
  if (h >= 0 && h < 7) return 'ASIA';
  if (h >= 7 && h < 13) return 'LONDON';
  if (h >= 13 && h < 21) return 'NEW_YORK';
  return 'ROLLOVER';
}

export function aggregatePartialCloseDeals(
  deals: Array<{
    positionKey: string;
    symbol: string;
    direction: 'BUY' | 'SELL';
    volume: string;
    grossProfit: string;
    commission: string;
    swap: string;
    otherFees?: string;
    closedAt: string;
  }>,
): Array<{
  externalTradeId: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  totalVolume: string;
  grossProfit: string;
  commission: string;
  swap: string;
  otherFees: string;
  netProfit: string;
  closedAt: string;
  legCount: number;
}> {
  const grouped = new Map<string, typeof deals>();
  for (const deal of deals) {
    const arr = grouped.get(deal.positionKey) ?? [];
    arr.push(deal);
    grouped.set(deal.positionKey, arr);
  }
  const out = [];
  for (const [key, legs] of grouped.entries()) {
    let totalVol = ZERO;
    let totalGross = ZERO;
    let totalComm = ZERO;
    let totalSwap = ZERO;
    let totalOther = ZERO;
    let latestClosed = legs[0].closedAt;
    for (const leg of legs) {
      totalVol = totalVol.plus(parseDec(leg.volume) ?? ZERO);
      totalGross = totalGross.plus(parseDec(leg.grossProfit) ?? ZERO);
      totalComm = totalComm.plus(parseDec(leg.commission) ?? ZERO);
      totalSwap = totalSwap.plus(parseDec(leg.swap) ?? ZERO);
      totalOther = totalOther.plus(parseDec(leg.otherFees) ?? ZERO);
      if (new Date(leg.closedAt).getTime() > new Date(latestClosed).getTime()) {
        latestClosed = leg.closedAt;
      }
    }
    const net = totalGross.plus(totalComm).plus(totalSwap).plus(totalOther);
    out.push({
      externalTradeId: key,
      symbol: legs[0].symbol,
      direction: legs[0].direction,
      totalVolume: fmt(totalVol, 4),
      grossProfit: fmt(totalGross, 4),
      commission: fmt(totalComm, 4),
      swap: fmt(totalSwap, 4),
      otherFees: fmt(totalOther, 4),
      netProfit: fmt(net, 4),
      closedAt: latestClosed,
      legCount: legs.length,
    });
  }
  return out.sort((a, b) => a.closedAt.localeCompare(b.closedAt) || a.externalTradeId.localeCompare(b.externalTradeId));
}

function summarizeBucket(key: string, items: NormalizedTradeResult[]): PerformanceBucketDto {
  let wins = 0;
  let losses = 0;
  let be = 0;
  let grossWin = ZERO;
  let grossLossAbs = ZERO;
  let netTotal = ZERO;

  for (const item of items) {
    netTotal = netTotal.plus(item.netProfit);
    if (item.netProfit.gt(ZERO)) {
      wins += 1;
      grossWin = grossWin.plus(item.netProfit);
    } else if (item.netProfit.lt(ZERO)) {
      losses += 1;
      grossLossAbs = grossLossAbs.plus(item.netProfit.abs());
    } else {
      be += 1;
    }
  }

  const total = items.length;
  const winRate = total > 0 ? new Decimal(wins).div(total).mul(HUNDRED) : null;
  let profitFactor: string | null = null;
  let profitFactorReason: string | null = null;
  if (total === 0) {
    profitFactorReason = 'NO_CLOSED_TRADES';
  } else if (grossLossAbs.isZero()) {
    profitFactorReason = wins > 0 ? 'ZERO_LOSS_TRADES' : 'NO_WINNING_OR_LOSING_TRADES';
  } else {
    profitFactor = fmt(grossWin.div(grossLossAbs), 4);
  }

  return {
    key,
    totalTrades: total,
    winningTrades: wins,
    losingTrades: losses,
    breakevenTrades: be,
    winRatePercent: fmtOpt(winRate, 2),
    netProfit: fmt(netTotal, 4),
    grossProfit: fmt(grossWin, 4),
    grossLoss: fmt(grossLossAbs.negated(), 4),
    profitFactor,
    profitFactorReason,
  };
}

function groupBuckets(
  items: NormalizedTradeResult[],
  keyFn: (t: NormalizedTradeResult) => string,
): PerformanceBucketDto[] {
  const map = new Map<string, NormalizedTradeResult[]>();
  for (const item of items) {
    const k = keyFn(item);
    const arr = map.get(k) ?? [];
    arr.push(item);
    map.set(k, arr);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, group]) => summarizeBucket(key, group));
}

export function calculateClosedTradeAnalytics(
  trades: readonly ClosedTradeInput[],
  options: AnalyticsOptions = {},
): FullAnalyticsResult {
  const asOf = options.asOf ?? new Date().toISOString();
  const usdToUsc = parseDec(options.usdToUscRate) ?? HUNDRED;
  const targetCurrency = (options.targetCurrency ?? trades[0]?.accountCurrency ?? 'USD').trim().toUpperCase();

  const equityNote =
    'True equity drawdown requires historical equity snapshots including unrealized P&L. Only closed-trade realized P&L drawdown (and balance drawdown when startingBalance is supplied) is computed.';
  const disclaimer =
    'Historical analytics are informational only and do not guarantee future trading performance.';

  // Deterministic sort: closedAt ascending, then stable trade id
  const sorted = [...trades].sort((a, b) => {
    const ta = new Date(a.closedAt).getTime();
    const tb = new Date(b.closedAt).getTime();
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });

  const normalized: NormalizedTradeResult[] = [];
  const unconvertedCurrencies = new Set<string>();
  const sources = new Set<string>();
  let anySimulated = false;

  for (const trade of sorted) {
    const src = trade.source || 'MANUAL';
    sources.add(src);
    if (trade.isSimulated) anySimulated = true;

    const fromCurrency = (trade.accountCurrency || 'USD').trim().toUpperCase();
    const baseAmounts = normalizeTradeNetProfit(trade);

    const convGross = convertCurrencyAmount(baseAmounts.grossProfit, fromCurrency, targetCurrency, usdToUsc, options.fxRates);
    const convComm = convertCurrencyAmount(baseAmounts.commission, fromCurrency, targetCurrency, usdToUsc, options.fxRates);
    const convSwap = convertCurrencyAmount(baseAmounts.swap, fromCurrency, targetCurrency, usdToUsc, options.fxRates);
    const convOther = convertCurrencyAmount(baseAmounts.otherFees, fromCurrency, targetCurrency, usdToUsc, options.fxRates);
    const convNet = convertCurrencyAmount(baseAmounts.netProfit, fromCurrency, targetCurrency, usdToUsc, options.fxRates);

    if (!convNet || !convGross || !convComm || !convSwap || !convOther) {
      unconvertedCurrencies.add(fromCurrency);
      continue;
    }

    // Realized R multiple: computed strictly from documented initialRiskAmount (> 0)
    const initRisk = parseDec(trade.initialRiskAmount);
    const convRisk =
      initRisk && initRisk.gt(ZERO)
        ? convertCurrencyAmount(initRisk, fromCurrency, targetCurrency, usdToUsc, options.fxRates)
        : null;
    const rMult = convRisk && convRisk.gt(ZERO) ? convNet.div(convRisk) : null;

    normalized.push({
      id: trade.id,
      closedAt: trade.closedAt,
      symbol: (trade.symbol ?? 'UNSPECIFIED').toUpperCase(),
      direction: trade.direction ?? 'UNKNOWN',
      strategyId: trade.strategyId ?? 'UNASSIGNED',
      sessionLabel: deriveSessionLabel(trade.closedAt, trade.sessionLabel),
      source: src,
      isSimulated: trade.isSimulated,
      currency: targetCurrency,
      grossProfit: convGross,
      commission: convComm,
      swap: convSwap,
      otherFees: convOther,
      netProfit: convNet,
      realizedRMultiple: rMult,
    });
  }

  const total = normalized.length;
  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let totalGrossProfit = ZERO;
  let totalGrossLossAbs = ZERO;
  let totalNetProfit = ZERO;
  let totalCommission = ZERO;
  let totalSwap = ZERO;
  let totalOtherFees = ZERO;
  let rSum = ZERO;
  let rCount = 0;

  let currentWinStreak = 0;
  let currentLossStreak = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;

  let cumulative = ZERO;
  let peakCumulative = ZERO;
  let maxRealizedDd = ZERO;

  const startingBal = parseDec(options.startingBalance);
  let peakBalance = startingBal !== null && startingBal.gt(ZERO) ? startingBal : null;
  let maxBalDdAmt: Decimal | null = startingBal !== null && startingBal.gt(ZERO) ? ZERO : null;
  let maxBalDdPct: Decimal | null = startingBal !== null && startingBal.gt(ZERO) ? ZERO : null;

  const pnlCurve: PnlCurvePointDto[] = [];

  for (const t of normalized) {
    totalNetProfit = totalNetProfit.plus(t.netProfit);
    totalCommission = totalCommission.plus(t.commission);
    totalSwap = totalSwap.plus(t.swap);
    totalOtherFees = totalOtherFees.plus(t.otherFees);

    if (t.netProfit.gt(ZERO)) {
      wins += 1;
      totalGrossProfit = totalGrossProfit.plus(t.netProfit);
      currentWinStreak += 1;
      currentLossStreak = 0;
      if (currentWinStreak > maxConsecutiveWins) maxConsecutiveWins = currentWinStreak;
    } else if (t.netProfit.lt(ZERO)) {
      losses += 1;
      totalGrossLossAbs = totalGrossLossAbs.plus(t.netProfit.abs());
      currentLossStreak += 1;
      currentWinStreak = 0;
      if (currentLossStreak > maxConsecutiveLosses) maxConsecutiveLosses = currentLossStreak;
    } else {
      breakeven += 1;
      currentWinStreak = 0;
      currentLossStreak = 0;
    }

    if (t.realizedRMultiple !== null) {
      rSum = rSum.plus(t.realizedRMultiple);
      rCount += 1;
    }

    cumulative = cumulative.plus(t.netProfit);
    if (cumulative.gt(peakCumulative)) {
      peakCumulative = cumulative;
    }
    const ddAmt = peakCumulative.minus(cumulative);
    if (ddAmt.gt(maxRealizedDd)) {
      maxRealizedDd = ddAmt;
    }

    let balanceAfterStr: string | null = null;
    let balanceDdPctStr: string | null = null;
    if (startingBal !== null && startingBal.gt(ZERO) && peakBalance !== null && maxBalDdAmt !== null && maxBalDdPct !== null) {
      const bal = startingBal.plus(cumulative);
      balanceAfterStr = fmt(bal, 4);
      if (bal.gt(peakBalance)) peakBalance = bal;
      const bDd = peakBalance.minus(bal);
      if (bDd.gt(maxBalDdAmt)) maxBalDdAmt = bDd;
      const bDdPct = peakBalance.gt(ZERO) ? bDd.div(peakBalance).mul(HUNDRED) : ZERO;
      balanceDdPctStr = fmt(bDdPct, 2);
      if (bDdPct.gt(maxBalDdPct)) maxBalDdPct = bDdPct;
    }

    pnlCurve.push({
      tradeId: t.id,
      closedAt: t.closedAt,
      tradeNetProfit: fmt(t.netProfit, 4),
      cumulativeNetProfit: fmt(cumulative, 4),
      peakCumulativeNetProfit: fmt(peakCumulative, 4),
      drawdownAmount: fmt(ddAmt, 4),
      balanceAfter: balanceAfterStr,
      balanceDrawdownPercent: balanceDdPctStr,
    });
  }

  let profitFactor: string | null = null;
  let profitFactorReason: string | null = null;
  if (total === 0) {
    profitFactorReason = 'NO_CLOSED_TRADES';
  } else if (totalGrossLossAbs.isZero()) {
    profitFactorReason = wins > 0 ? 'ZERO_LOSS_TRADES' : 'NO_WINNING_OR_LOSING_TRADES';
  } else {
    profitFactor = fmt(totalGrossProfit.div(totalGrossLossAbs), 4);
  }

  const winRate = total > 0 ? new Decimal(wins).div(total).mul(HUNDRED) : null;
  const lossRate = total > 0 ? new Decimal(losses).div(total).mul(HUNDRED) : null;
  const avgWin = wins > 0 ? totalGrossProfit.div(wins) : null;
  const avgLoss = losses > 0 ? totalGrossLossAbs.negated().div(losses) : null;
  const avgNet = total > 0 ? totalNetProfit.div(total) : null;
  const avgR = rCount > 0 ? rSum.div(rCount) : null;

  const sourceLabel = sources.size === 0 ? 'NONE' : sources.size === 1 ? Array.from(sources)[0] : 'MIXED';
  const completeness: 'COMPLETE' | 'PARTIAL' | 'EMPTY' =
    total === 0 ? 'EMPTY' : unconvertedCurrencies.size > 0 ? 'PARTIAL' : 'COMPLETE';

  return {
    overview: {
      asOf,
      dateRange: { from: options.dateFrom ?? null, to: options.dateTo ?? null },
      source: sourceLabel,
      currency: targetCurrency,
      mixedCurrenciesDetected: unconvertedCurrencies.size > 0,
      unconvertedCurrencies: Array.from(unconvertedCurrencies).sort(),
      sampleSize: total,
      completeness,
      isSimulated: anySimulated,
      calculationVersion: PHASE6_ANALYTICS_VERSION,
      totalClosedTrades: total,
      winningTrades: wins,
      losingTrades: losses,
      breakevenTrades: breakeven,
      winRatePercent: fmtOpt(winRate, 2),
      lossRatePercent: fmtOpt(lossRate, 2),
      winRatePolicy: 'winningTrades / totalClosedTrades * 100 (breakeven trades included in denominator)',
      totalGrossProfit: fmt(totalGrossProfit, 4),
      totalGrossLoss: fmt(totalGrossLossAbs.negated(), 4),
      totalNetProfit: fmt(totalNetProfit, 4),
      totalCommission: fmt(totalCommission, 4),
      totalSwap: fmt(totalSwap, 4),
      totalOtherFees: fmt(totalOtherFees, 4),
      profitFactor,
      profitFactorReason,
      averageWinningTrade: fmtOpt(avgWin, 4),
      averageLosingTrade: fmtOpt(avgLoss, 4),
      averageNetResult: fmtOpt(avgNet, 4),
      averageRMultiple: fmtOpt(avgR, 4),
      rExpectancy: fmtOpt(avgR, 4),
      rSampleSize: rCount,
      monetaryExpectancy: fmtOpt(avgNet, 4),
      maxRealizedPnlDrawdown: fmt(maxRealizedDd, 4),
      maxBalanceDrawdownAmount: fmtOpt(maxBalDdAmt, 4),
      maxBalanceDrawdownPercent: fmtOpt(maxBalDdPct, 2),
      trueEquityDrawdown: null,
      equityDrawdownNote: equityNote,
      maxConsecutiveWins,
      maxConsecutiveLosses,
      disclaimer,
    },
    pnlCurve,
    drawdown: {
      currency: targetCurrency,
      asOf,
      calculationVersion: PHASE6_ANALYTICS_VERSION,
      maxRealizedPnlDrawdown: fmt(maxRealizedDd, 4),
      maxBalanceDrawdownAmount: fmtOpt(maxBalDdAmt, 4),
      maxBalanceDrawdownPercent: fmtOpt(maxBalDdPct, 2),
      trueEquityDrawdown: null,
      equityDrawdownNote: equityNote,
      points: pnlCurve,
    },
    daily: groupBuckets(normalized, (t) => t.closedAt.slice(0, 10)),
    weekly: groupBuckets(normalized, (t) => utcIsoWeekKey(t.closedAt)),
    monthly: groupBuckets(normalized, (t) => t.closedAt.slice(0, 7)),
    symbols: groupBuckets(normalized, (t) => t.symbol),
    strategies: groupBuckets(normalized, (t) => t.strategyId),
    directions: groupBuckets(normalized, (t) => t.direction),
    sessions: groupBuckets(normalized, (t) => t.sessionLabel),
  };
}
