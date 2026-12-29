import {
  AverageEntryGroupDto,
  AverageEntryPositionInput,
  OhlcCandle,
  RiskCalculationMode,
  RiskCalculationStatus,
} from '@bui-help/shared-types';
import Decimal from 'decimal.js';
import { toDecimal } from './decimal';

export interface SignalGeometryInput {
  direction: 'BUY' | 'SELL';
  entryPrice: string | number | Decimal;
  entryLow?: string | number | Decimal | null;
  entryHigh?: string | number | Decimal | null;
  stopLoss: string | number | Decimal;
  tp1: string | number | Decimal;
  tp2?: string | number | Decimal | null;
  tickSize: string | number | Decimal;
}

export interface SignalGeometryValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Deterministic TP/SL geometry validator.
 * BUY:  SL < Entry < TP1 < TP2
 * SELL: TP2 < TP1 < Entry < SL
 * Also checks optional entry zone bounds and tick-size alignment.
 */
export function validateSignalGeometry(input: SignalGeometryInput): SignalGeometryValidationResult {
  let entry: Decimal;
  let sl: Decimal;
  let tp1: Decimal;
  let tp2: Decimal | null = null;
  let tickSize: Decimal;

  try {
    entry = toDecimal(input.entryPrice);
    sl = toDecimal(input.stopLoss);
    tp1 = toDecimal(input.tp1);
    tp2 = input.tp2 !== undefined && input.tp2 !== null ? toDecimal(input.tp2) : null;
    tickSize = toDecimal(input.tickSize);
  } catch {
    return { valid: false, reason: 'Non-numeric price or tick size value.' };
  }

  if (entry.lte(0) || sl.lte(0) || tp1.lte(0) || (tp2 && tp2.lte(0))) {
    return { valid: false, reason: 'Prices must be strictly positive.' };
  }
  if (tickSize.lte(0)) {
    return { valid: false, reason: 'Tick size must be strictly positive.' };
  }

  const pricesToCheck = [entry, sl, tp1, ...(tp2 ? [tp2] : [])];
  for (const p of pricesToCheck) {
    if (!p.mod(tickSize).isZero()) {
      return {
        valid: false,
        reason: `Price ${p.toString()} is not aligned to tick size ${tickSize.toString()}.`,
      };
    }
  }

  if (input.entryLow !== undefined && input.entryLow !== null && input.entryHigh !== undefined && input.entryHigh !== null) {
    const low = toDecimal(input.entryLow);
    const high = toDecimal(input.entryHigh);
    if (low.lte(0) || high.lte(0) || low.gt(high)) {
      return { valid: false, reason: 'Entry zone requires 0 < entryLow <= entryHigh.' };
    }
    if (entry.lt(low) || entry.gt(high)) {
      return { valid: false, reason: 'Reference entry price must lie within [entryLow, entryHigh].' };
    }
  }

  if (input.direction === 'BUY') {
    if (!(sl.lt(entry) && entry.lt(tp1))) {
      return { valid: false, reason: 'BUY signal requires SL < Entry < TP1.' };
    }
    if (tp2 && !tp1.lt(tp2)) {
      return { valid: false, reason: 'BUY signal requires TP1 < TP2.' };
    }
  } else {
    if (!(tp1.lt(entry) && entry.lt(sl))) {
      return { valid: false, reason: 'SELL signal requires TP1 < Entry < SL.' };
    }
    if (tp2 && !tp2.lt(tp1)) {
      return { valid: false, reason: 'SELL signal requires TP2 < TP1.' };
    }
  }

  return { valid: true };
}

export type OhlcTriggerOutcome =
  | 'TP2_HIT'
  | 'TP1_HIT'
  | 'SL_HIT'
  | 'NO_TRIGGER'
  | 'AMBIGUOUS';

/**
 * Evaluates TP/SL exit outcome on a candle bar with an explicit AMBIGUOUS policy:
 * If both SL and TP fall inside the same OHLC range without finer tick data,
 * NEVER fabricate event ordering — return 'AMBIGUOUS'.
 */
export function evaluateOhlcTriggerOutcome(params: {
  direction: 'BUY' | 'SELL';
  bar: OhlcCandle;
  stopLoss: Decimal;
  tp1: Decimal;
  tp2?: Decimal | null;
  alreadyHitTp1?: boolean;
}): OhlcTriggerOutcome {
  const high = toDecimal(params.bar.high);
  const low = toDecimal(params.bar.low);
  const sl = params.stopLoss;
  const tp1 = params.tp1;
  const tp2 = params.tp2 ?? null;

  const slHit = params.direction === 'BUY' ? low.lte(sl) : high.gte(sl);
  const tp1Hit =
    !params.alreadyHitTp1 &&
    (params.direction === 'BUY' ? high.gte(tp1) : low.lte(tp1));
  const tp2Hit =
    tp2 !== null && (params.direction === 'BUY' ? high.gte(tp2) : low.lte(tp2));

  if (slHit && (tp1Hit || tp2Hit)) {
    return 'AMBIGUOUS';
  }
  if (slHit) return 'SL_HIT';
  if (tp2Hit) return 'TP2_HIT';
  if (tp1Hit) return 'TP1_HIT';
  return 'NO_TRIGGER';
}

export interface RiskCalcInput {
  direction: 'BUY' | 'SELL';
  mode: RiskCalculationMode;
  entryPrice: string;
  stopLossPrice: string;
  tp1Price?: string;
  tp2Price?: string;
  accountEquity: string;
  accountCurrency: 'USD' | 'USC';
  riskPercentage?: string;
  fixedRiskAmount?: string;
  lotSize?: string;
  tickSize: string;
  lossTickValueInQuote: string;
  /** Required multiplier converting 1 unit of quote/profit currency into accountCurrency (USD or USC). */
  quoteToAccountRate: string;
  /** Multiplier converting 1 unit of accountCurrency to USD (e.g. "1" for USD, "0.01" for confirmed USC). */
  accountToUsdRate: string;
  minLot: string;
  maxLot: string;
  lotStep: string;
  spreadPoints?: string;
  pointSize?: string;
  commissionPerLotInAccount?: string;
  includeSpreadCost?: boolean;
  includeCommission?: boolean;
}

export interface RiskCalcOutput {
  status: RiskCalculationStatus;
  riskPercentage: string | null;
  riskBudget: string;
  stopDistance: string;
  tickDistance: string;
  spreadCostPerLot: string;
  commissionPerLot: string;
  estimatedTotalLossPerLot: string;
  rawLotSize: string;
  normalizedLotSize: string;
  estimatedRisk: string;
  estimatedRiskUsd: string;
  riskRewardTp1: string | null;
  riskRewardTp2: string | null;
  warnings: string[];
  assumptions: string[];
}

function getDecimalPlaces(step: Decimal): number {
  const s = step.toFixed();
  const idx = s.indexOf('.');
  return idx === -1 ? 0 : s.length - idx - 1;
}

/**
 * Pure Decimal risk calculator supporting USD & confirmed USC accounts.
 * - Normalizes lot sizes strictly DOWN onto the broker `[minLot + k * lotStep]` grid so risk
 *   never silently exceeds the requested risk budget.
 * - Never forces below-min volumes upward to minLot.
 */
export function calculatePositionRisk(input: RiskCalcInput): RiskCalcOutput {
  const entry = toDecimal(input.entryPrice);
  const sl = toDecimal(input.stopLossPrice);
  const equity = toDecimal(input.accountEquity);
  const tickSize = toDecimal(input.tickSize);
  const lossTickValueQuote = toDecimal(input.lossTickValueInQuote);
  const quoteToAccount = toDecimal(input.quoteToAccountRate);
  const accountToUsd = toDecimal(input.accountToUsdRate);
  const minLot = toDecimal(input.minLot);
  const maxLot = toDecimal(input.maxLot);
  const lotStep = toDecimal(input.lotStep);

  const allDecimals = [entry, sl, equity, tickSize, lossTickValueQuote, quoteToAccount, accountToUsd, minLot, maxLot, lotStep];
  if (allDecimals.some((d) => !d.isFinite())) {
    throw new Error('All financial inputs must be finite numbers (NaN/Infinity rejected).');
  }
  if (equity.lte(0)) throw new Error('Account equity must be strictly positive.');
  if (entry.lte(0) || sl.lte(0)) throw new Error('Entry and stop loss prices must be strictly positive.');
  if (tickSize.lte(0) || lossTickValueQuote.lte(0)) {
    throw new Error('Symbol tickSize and lossTickValue must be strictly positive.');
  }
  if (quoteToAccount.lte(0) || accountToUsd.lte(0)) {
    throw new Error('Currency conversion rates must be strictly positive.');
  }
  if (minLot.lte(0) || maxLot.lt(minLot) || lotStep.lte(0)) {
    throw new Error('Invalid broker lot constraints (minLot/maxLot/lotStep).');
  }

  if (input.direction === 'BUY' && sl.gte(entry)) {
    throw new Error('BUY position requires stopLossPrice < entryPrice.');
  }
  if (input.direction === 'SELL' && sl.lte(entry)) {
    throw new Error('SELL position requires stopLossPrice > entryPrice.');
  }

  const stopDistance = entry.minus(sl).abs();
  if (stopDistance.isZero()) {
    throw new Error('Stop distance cannot be zero.');
  }

  const tickDistance = stopDistance.div(tickSize);
  const lossTickValueInAccount = lossTickValueQuote.times(quoteToAccount);

  const assumptions: string[] = [
    `Linear tick-value model: lossPerLot = (|entry - sl| / tickSize) * tickValueInAccountCurrency.`,
    `Lot size rounded strictly DOWN to lotStep=${lotStep.toFixed()} anchored at minLot=${minLot.toFixed()}.`,
  ];
  const warnings: string[] = [];

  let spreadCostPerLot = new Decimal(0);
  if (input.includeSpreadCost && input.spreadPoints && input.pointSize) {
    const spreadPrice = toDecimal(input.spreadPoints).times(toDecimal(input.pointSize));
    if (spreadPrice.gt(0)) {
      spreadCostPerLot = spreadPrice.div(tickSize).times(lossTickValueInAccount);
      assumptions.push(
        `Spread cost included ONCE as spreadPoints(${input.spreadPoints}) * pointSize(${input.pointSize}). Ensure entry price does not already embed exit spread.`,
      );
    }
  } else {
    assumptions.push('Spread cost NOT added separately (set includeSpreadCost=true to include).');
  }

  let commissionPerLot = new Decimal(0);
  if (input.includeCommission && input.commissionPerLotInAccount) {
    commissionPerLot = toDecimal(input.commissionPerLotInAccount);
    if (commissionPerLot.lt(0)) {
      throw new Error('Commission per lot cannot be negative.');
    }
    assumptions.push(`Round-turn commission per lot included: ${commissionPerLot.toFixed(4)} ${input.accountCurrency}.`);
  }

  const lossPerLotPriceOnly = tickDistance.times(lossTickValueInAccount);
  const totalLossPerLot = lossPerLotPriceOnly.plus(spreadCostPerLot).plus(commissionPerLot);
  if (totalLossPerLot.lte(0)) {
    throw new Error('Estimated loss per lot must be strictly positive.');
  }

  let riskBudget: Decimal;
  let riskPercentage: string | null = null;
  let rawLot: Decimal;

  if (input.mode === RiskCalculationMode.RISK_PERCENTAGE) {
    if (!input.riskPercentage) throw new Error('riskPercentage is required for RISK_PERCENTAGE mode.');
    const pct = toDecimal(input.riskPercentage);
    if (pct.lte(0) || pct.gt(100)) throw new Error('riskPercentage must be in (0, 100].');
    riskPercentage = pct.toFixed(4);
    riskBudget = equity.times(pct).div(100);
    rawLot = riskBudget.div(totalLossPerLot);
  } else if (input.mode === RiskCalculationMode.FIXED_RISK_AMOUNT) {
    if (!input.fixedRiskAmount) throw new Error('fixedRiskAmount is required for FIXED_RISK_AMOUNT mode.');
    riskBudget = toDecimal(input.fixedRiskAmount);
    if (riskBudget.lte(0)) throw new Error('fixedRiskAmount must be strictly positive.');
    riskPercentage = riskBudget.div(equity).times(100).toFixed(4);
    rawLot = riskBudget.div(totalLossPerLot);
  } else {
    if (!input.lotSize) throw new Error('lotSize is required for LOT_SIZE_ESTIMATE mode.');
    rawLot = toDecimal(input.lotSize);
    if (rawLot.lte(0)) throw new Error('lotSize must be strictly positive.');
    riskBudget = rawLot.times(totalLossPerLot);
    riskPercentage = riskBudget.div(equity).times(100).toFixed(4);
  }

  const lotDigits = Math.max(getDecimalPlaces(lotStep), getDecimalPlaces(minLot), 2);
  let normalizedLot: Decimal;
  let status: RiskCalculationStatus = RiskCalculationStatus.ESTIMATED;

  if (rawLot.lt(minLot)) {
    normalizedLot = new Decimal(0);
    status = RiskCalculationStatus.BELOW_MIN_LOT;
    warnings.push(
      `Calculated raw lot (${rawLot.toFixed(lotDigits + 2)}) is below broker minLot (${minLot.toFixed(lotDigits)}). Volume is NOT forced up to avoid exceeding your risk budget.`,
    );
  } else {
    const steps = rawLot.minus(minLot).div(lotStep).floor();
    normalizedLot = minLot.plus(steps.times(lotStep));
    if (normalizedLot.gt(maxLot)) {
      normalizedLot = maxLot;
      status = RiskCalculationStatus.EXCEEDS_MAX_LOT;
      warnings.push(
        `Calculated raw lot (${rawLot.toFixed(lotDigits + 2)}) exceeds broker maxLot (${maxLot.toFixed(lotDigits)}). Capped at maxLot.`,
      );
    }
  }

  const estimatedRisk = normalizedLot.times(totalLossPerLot);
  const estimatedRiskUsd = estimatedRisk.times(accountToUsd);

  let riskRewardTp1: string | null = null;
  let riskRewardTp2: string | null = null;
  if (input.tp1Price) {
    const tp1 = toDecimal(input.tp1Price);
    if (input.direction === 'BUY' && tp1.lte(entry)) {
      throw new Error('BUY tp1Price must be strictly above entryPrice.');
    }
    if (input.direction === 'SELL' && tp1.gte(entry)) {
      throw new Error('SELL tp1Price must be strictly below entryPrice.');
    }
    riskRewardTp1 = tp1.minus(entry).abs().div(stopDistance).toFixed(2);
  }
  if (input.tp2Price) {
    const tp2 = toDecimal(input.tp2Price);
    if (input.direction === 'BUY' && tp2.lte(entry)) {
      throw new Error('BUY tp2Price must be strictly above entryPrice.');
    }
    if (input.direction === 'SELL' && tp2.gte(entry)) {
      throw new Error('SELL tp2Price must be strictly below entryPrice.');
    }
    if (input.tp1Price) {
      const tp1 = toDecimal(input.tp1Price);
      if (input.direction === 'BUY' && tp2.lte(tp1)) {
        throw new Error('BUY tp2Price must be strictly above tp1Price.');
      }
      if (input.direction === 'SELL' && tp2.gte(tp1)) {
        throw new Error('SELL tp2Price must be strictly below tp1Price.');
      }
    }
    riskRewardTp2 = tp2.minus(entry).abs().div(stopDistance).toFixed(2);
  }

  return {
    status,
    riskPercentage,
    riskBudget: riskBudget.toFixed(4),
    stopDistance: stopDistance.toFixed(Math.max(getDecimalPlaces(tickSize), 2)),
    tickDistance: tickDistance.toFixed(2),
    spreadCostPerLot: spreadCostPerLot.toFixed(4),
    commissionPerLot: commissionPerLot.toFixed(4),
    estimatedTotalLossPerLot: totalLossPerLot.toFixed(4),
    rawLotSize: rawLot.toFixed(lotDigits + 2),
    normalizedLotSize: normalizedLot.toFixed(lotDigits),
    estimatedRisk: estimatedRisk.toFixed(4),
    estimatedRiskUsd: estimatedRiskUsd.toFixed(4),
    riskRewardTp1,
    riskRewardTp2,
    warnings,
    assumptions,
  };
}

/**
 * Pure weighted-average entry price calculator for future Phase 5 position groups.
 * Strictly separates by (symbol, direction, contractSize); never mixes BUY and SELL
 * or incompatible contract definitions.
 */
export function calculateWeightedAverageEntry(
  positions: readonly AverageEntryPositionInput[],
): AverageEntryGroupDto[] {
  if (positions.length === 0) {
    throw new Error('At least one position is required.');
  }

  const buckets = new Map<
    string,
    {
      symbol: string;
      direction: 'BUY' | 'SELL';
      contractSize: string;
      weightedSum: Decimal;
      totalVolume: Decimal;
      count: number;
    }
  >();

  for (const pos of positions) {
    const symbol = pos.symbol.trim().toUpperCase();
    const volume = toDecimal(pos.volume);
    const price = toDecimal(pos.entryPrice);
    const contractSize = pos.contractSize ? toDecimal(pos.contractSize).toFixed() : 'DEFAULT';

    if (!symbol) throw new Error('Position symbol is required.');
    if (volume.lte(0)) throw new Error('Position volume must be strictly positive.');
    if (price.lte(0)) throw new Error('Position entryPrice must be strictly positive.');

    const key = `${symbol}|${pos.direction}|${contractSize}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        symbol,
        direction: pos.direction,
        contractSize,
        weightedSum: new Decimal(0),
        totalVolume: new Decimal(0),
        count: 0,
      };
      buckets.set(key, bucket);
    }
    bucket.weightedSum = bucket.weightedSum.plus(price.times(volume));
    bucket.totalVolume = bucket.totalVolume.plus(volume);
    bucket.count += 1;
  }

  return Array.from(buckets.values()).map((b) => {
    if (b.totalVolume.lte(0)) {
      throw new Error(`Zero total volume for group ${b.symbol} ${b.direction}.`);
    }
    return {
      symbol: b.symbol,
      direction: b.direction,
      contractSize: b.contractSize,
      positionCount: b.count,
      totalVolume: b.totalVolume.toFixed(4),
      weightedAverageEntry: b.weightedSum.div(b.totalVolume).toFixed(5),
    };
  });
}
