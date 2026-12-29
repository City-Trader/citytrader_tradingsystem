import {
  MarketDataProviderType,
  MarketStatus,
  NormalizedQuote,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import Decimal from 'decimal.js';
import { computeSpread, formatDecimalString, toDecimal, toPriceNumber } from './decimal';
import { getMarketStatus } from './trading-session';

export interface RawTickInput {
  symbol: string;
  bid: number | string;
  ask: number | string;
  last?: number | string;
  volume?: number;
  time_msc: number;
  source: MarketDataProviderType;
  digits: number;
  receivedAtMsc?: number;
  sequenceHint?: string | number;
}

export interface NormalizedTick {
  symbol: string;
  bid: Decimal;
  ask: Decimal;
  last?: Decimal;
  spread: Decimal;
  volume: number;
  time_msc: number;
  receivedAtMsc: number;
  latencyMs: number;
  source: MarketDataProviderType;
  marketStatus: MarketStatus;
  digits: number;
  isOutOfOrder: boolean;
  quote: NormalizedQuote;
}

export type TickRejectReason =
  | 'INVALID_SYMBOL'
  | 'INVALID_PRICE'
  | 'CROSSED_MARKET'
  | 'INVALID_TIMESTAMP'
  | 'DUPLICATE_TICK'
  | 'OUT_OF_ORDER_TOO_OLD';

export type TickNormalizeResult =
  | { accepted: true; tick: NormalizedTick }
  | { accepted: false; reason: TickRejectReason; detail: string };

export interface TickNormalizerOptions {
  duplicateWindowSize?: number;
  outOfOrderWindowMs?: number;
  ignoreMarketHours?: boolean;
  sessionBySymbol?: Map<string, TradingSessionConfig>;
  defaultSession: TradingSessionConfig;
}

export interface TickNormalizerStats {
  acceptedTicks: number;
  duplicateTicks: number;
  outOfOrderAcceptedTicks: number;
  droppedOutOfOrderTicks: number;
  invalidTicks: number;
  lastTickTimeMsc: number | null;
  lastLatencyMs: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
}

export class TickNormalizer {
  private readonly duplicateWindowSize: number;
  private readonly outOfOrderWindowMs: number;
  private readonly ignoreMarketHours: boolean;
  private readonly defaultSession: TradingSessionConfig;
  private readonly sessionBySymbol: Map<string, TradingSessionConfig>;

  private readonly seenKeys = new Set<string>();
  private readonly seenQueue: string[] = [];
  private readonly latestTimeBySymbol = new Map<string, number>();

  private acceptedTicks = 0;
  private duplicateTicks = 0;
  private outOfOrderAcceptedTicks = 0;
  private droppedOutOfOrderTicks = 0;
  private invalidTicks = 0;
  private lastTickTimeMsc: number | null = null;
  private lastLatencyMs = 0;
  private readonly latencySamples: number[] = [];
  private readonly maxLatencySamples = 500;

  constructor(options: TickNormalizerOptions) {
    this.duplicateWindowSize = options.duplicateWindowSize ?? 5000;
    this.outOfOrderWindowMs = options.outOfOrderWindowMs ?? 5000;
    this.ignoreMarketHours = options.ignoreMarketHours ?? false;
    this.defaultSession = options.defaultSession;
    this.sessionBySymbol = options.sessionBySymbol ?? new Map();
  }

  public normalize(raw: RawTickInput): TickNormalizeResult {
    const symbol = raw.symbol?.trim().toUpperCase();
    if (!symbol) {
      this.invalidTicks += 1;
      return { accepted: false, reason: 'INVALID_SYMBOL', detail: 'Symbol is empty.' };
    }

    if (!Number.isFinite(raw.time_msc) || raw.time_msc <= 0 || !Number.isInteger(raw.time_msc)) {
      this.invalidTicks += 1;
      return {
        accepted: false,
        reason: 'INVALID_TIMESTAMP',
        detail: `Invalid tick time_msc: ${String(raw.time_msc)}`,
      };
    }

    let bid: Decimal;
    let ask: Decimal;
    let last: Decimal | undefined;
    try {
      bid = toDecimal(raw.bid);
      ask = toDecimal(raw.ask);
      if (raw.last !== undefined && raw.last !== null) {
        last = toDecimal(raw.last);
      }
    } catch {
      this.invalidTicks += 1;
      return { accepted: false, reason: 'INVALID_PRICE', detail: 'Non-numeric price value.' };
    }

    if (!bid.isFinite() || !ask.isFinite() || bid.lte(0) || ask.lte(0)) {
      this.invalidTicks += 1;
      return {
        accepted: false,
        reason: 'INVALID_PRICE',
        detail: 'Bid and ask must be finite positive numbers.',
      };
    }

    if (last !== undefined && (!last.isFinite() || last.lte(0))) {
      this.invalidTicks += 1;
      return {
        accepted: false,
        reason: 'INVALID_PRICE',
        detail: 'Last price must be a finite positive number.',
      };
    }

    if (ask.lt(bid)) {
      this.invalidTicks += 1;
      return {
        accepted: false,
        reason: 'CROSSED_MARKET',
        detail: `Ask (${ask.toString()}) is lower than Bid (${bid.toString()}).`,
      };
    }

    const dedupeKey = [
      raw.source,
      symbol,
      raw.time_msc,
      formatDecimalString(bid, raw.digits),
      formatDecimalString(ask, raw.digits),
      last ? formatDecimalString(last, raw.digits) : '',
      raw.sequenceHint ?? '',
    ].join('|');

    if (this.seenKeys.has(dedupeKey)) {
      this.duplicateTicks += 1;
      return { accepted: false, reason: 'DUPLICATE_TICK', detail: `Duplicate key: ${dedupeKey}` };
    }

    const lastTime = this.latestTimeBySymbol.get(symbol);
    let isOutOfOrder = false;
    if (lastTime !== undefined && raw.time_msc < lastTime) {
      const lagMs = lastTime - raw.time_msc;
      if (lagMs > this.outOfOrderWindowMs) {
        this.droppedOutOfOrderTicks += 1;
        return {
          accepted: false,
          reason: 'OUT_OF_ORDER_TOO_OLD',
          detail: `Tick lagged by ${lagMs}ms (limit ${this.outOfOrderWindowMs}ms).`,
        };
      }
      isOutOfOrder = true;
    }

    // Record accepted tick in dedupe window
    this.recordSeenKey(dedupeKey);
    if (lastTime === undefined || raw.time_msc > lastTime) {
      this.latestTimeBySymbol.set(symbol, raw.time_msc);
    }

    const receivedAtMsc = raw.receivedAtMsc ?? Date.now();
    const latencyMs = Math.max(0, receivedAtMsc - raw.time_msc);
    this.recordLatency(latencyMs);

    const session = this.sessionBySymbol.get(symbol) ?? this.defaultSession;
    const marketStatus = getMarketStatus(raw.time_msc, session, this.ignoreMarketHours);
    const spread = computeSpread(bid, ask, raw.digits);

    this.acceptedTicks += 1;
    if (isOutOfOrder) {
      this.outOfOrderAcceptedTicks += 1;
    }
    this.lastTickTimeMsc =
      this.lastTickTimeMsc === null ? raw.time_msc : Math.max(this.lastTickTimeMsc, raw.time_msc);

    const quote: NormalizedQuote = {
      symbol,
      bid: toPriceNumber(bid, raw.digits),
      ask: toPriceNumber(ask, raw.digits),
      spread: toPriceNumber(spread, raw.digits),
      time_msc: raw.time_msc,
      source: raw.source,
      marketStatus,
    };

    return {
      accepted: true,
      tick: {
        symbol,
        bid,
        ask,
        last,
        spread,
        volume: raw.volume && raw.volume > 0 ? raw.volume : 1,
        time_msc: raw.time_msc,
        receivedAtMsc,
        latencyMs,
        source: raw.source,
        marketStatus,
        digits: raw.digits,
        isOutOfOrder,
        quote,
      },
    };
  }

  public getStats(): TickNormalizerStats {
    const avgLatencyMs =
      this.latencySamples.length === 0
        ? 0
        : this.latencySamples.reduce((sum, n) => sum + n, 0) / this.latencySamples.length;
    let p95LatencyMs = 0;
    if (this.latencySamples.length > 0) {
      const sorted = [...this.latencySamples].sort((a, b) => a - b);
      const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
      p95LatencyMs = sorted[idx];
    }
    return {
      acceptedTicks: this.acceptedTicks,
      duplicateTicks: this.duplicateTicks,
      outOfOrderAcceptedTicks: this.outOfOrderAcceptedTicks,
      droppedOutOfOrderTicks: this.droppedOutOfOrderTicks,
      invalidTicks: this.invalidTicks,
      lastTickTimeMsc: this.lastTickTimeMsc,
      lastLatencyMs: Math.round(this.lastLatencyMs * 100) / 100,
      avgLatencyMs: Math.round(avgLatencyMs * 100) / 100,
      p95LatencyMs: Math.round(p95LatencyMs * 100) / 100,
    };
  }

  private recordSeenKey(key: string): void {
    this.seenKeys.add(key);
    this.seenQueue.push(key);
    if (this.seenQueue.length > this.duplicateWindowSize) {
      const oldest = this.seenQueue.shift();
      if (oldest !== undefined) {
        this.seenKeys.delete(oldest);
      }
    }
  }

  private recordLatency(latencyMs: number): void {
    this.lastLatencyMs = latencyMs;
    this.latencySamples.push(latencyMs);
    if (this.latencySamples.length > this.maxLatencySamples) {
      this.latencySamples.shift();
    }
  }
}
