import {
  MarketDataProviderType,
  OhlcCandle,
  Timeframe,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import Decimal from 'decimal.js';
import { roundPrice, toPriceNumber } from './decimal';
import { RawTickInput } from './tick-normalizer';
import {
  TIMEFRAME_MS,
  getBucketOpenTimeMsc,
  isMarketOpen,
} from './trading-session';

/**
 * Mulberry32 deterministic PRNG so mock fixtures and benchmarks are reproducible.
 */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MockSymbolConfig {
  symbol: string;
  basePrice: number;
  spread: number;
  digits: number;
  session: TradingSessionConfig;
  volatilityPerMin?: number;
}

/**
 * Generates deterministic, realistic SIMULATED OHLC history and live ticks.
 * Every output is explicitly marked source: MOCK.
 */
export class DeterministicMockGenerator {
  private readonly rand: () => number;
  private readonly config: MockSymbolConfig;
  private readonly ignoreMarketHours: boolean;
  private currentBid: Decimal;
  private tickCounter = 0;

  constructor(config: MockSymbolConfig, seed: number, ignoreMarketHours = true) {
    this.config = config;
    this.rand = createSeededRandom(seed);
    this.ignoreMarketHours = ignoreMarketHours;
    this.currentBid = roundPrice(config.basePrice, config.digits);
  }

  public getCurrentBid(): number {
    return toPriceNumber(this.currentBid, this.config.digits);
  }

  /**
   * Generates `count` historical candles ending at the bucket containing `nowMsc`.
   * Skips closed-market intervals when `ignoreMarketHours` is false.
   * Anchors the final close price to `this.currentBid` so live ticks continue seamlessly.
   */
  public generateHistoricalCandles(
    timeframe: Timeframe,
    count: number,
    nowMsc: number,
  ): OhlcCandle[] {
    const tfMs = TIMEFRAME_MS[timeframe];
    const currentBucketOpenMsc = getBucketOpenTimeMsc(nowMsc, timeframe, this.config.session);
    const localRand = createSeededRandom(
      Math.floor(this.config.basePrice * 100) ^ timeframe.charCodeAt(0) ^ (timeframe.charCodeAt(1) << 8),
    );

    const bucketTimes: number[] = [];
    let cursor = currentBucketOpenMsc;
    const maxLookback = count * 6;
    let attempts = 0;

    while (bucketTimes.length < count && attempts < maxLookback) {
      if (isMarketOpen(cursor, this.config.session, this.ignoreMarketHours)) {
        bucketTimes.push(cursor);
      }
      cursor -= tfMs;
      attempts += 1;
    }

    bucketTimes.reverse();
    const volScale = (this.config.volatilityPerMin ?? 0.85) * Math.sqrt(tfMs / 60000);

    // Build backward from target anchor price so the latest candle closes right at basePrice.
    const closes = new Array<Decimal>(bucketTimes.length);
    if (bucketTimes.length > 0) {
      closes[bucketTimes.length - 1] = this.currentBid;
      for (let i = bucketTimes.length - 2; i >= 0; i -= 1) {
        const delta = (localRand() - 0.5) * 2 * volScale;
        const prev = closes[i + 1].minus(delta);
        closes[i] = Decimal.max(roundPrice(prev, this.config.digits), new Decimal(1));
      }
    }

    const candles: OhlcCandle[] = [];
    for (let i = 0; i < bucketTimes.length; i += 1) {
      const openTimeMsc = bucketTimes[i];
      const isLast = i === bucketTimes.length - 1;
      const close = closes[i];
      const open =
        i === 0
          ? roundPrice(close.minus((localRand() - 0.5) * volScale), this.config.digits)
          : closes[i - 1];
      const wickUp = Math.abs(localRand()) * volScale * 0.65;
      const wickDown = Math.abs(localRand()) * volScale * 0.65;
      const high = roundPrice(Decimal.max(open, close).plus(wickUp), this.config.digits);
      const low = roundPrice(
        Decimal.max(Decimal.min(open, close).minus(wickDown), new Decimal(1)),
        this.config.digits,
      );
      const volume = Math.max(12, Math.floor(25 + localRand() * 140 * Math.sqrt(tfMs / 60000)));

      candles.push({
        time: Math.floor(openTimeMsc / 1000),
        open: toPriceNumber(open, this.config.digits),
        high: toPriceNumber(high, this.config.digits),
        low: toPriceNumber(low, this.config.digits),
        close: toPriceNumber(close, this.config.digits),
        volume,
        isClosed: !isLast,
      });
    }

    return candles;
  }

  public nextTick(timeMsc = Date.now()): RawTickInput {
    this.tickCounter += 1;
    // Mean-reverting micro-walk around basePrice for realistic demo oscillation
    const anchor = new Decimal(this.config.basePrice);
    const pull = anchor.minus(this.currentBid).mul(0.008);
    const step = (this.rand() - 0.5) * 0.48;
    const nextBid = Decimal.max(
      roundPrice(this.currentBid.plus(step).plus(pull), this.config.digits),
      new Decimal(1),
    );
    this.currentBid = nextBid;

    const spreadJitter = (this.rand() - 0.5) * 0.08;
    const spread = Decimal.max(
      roundPrice(new Decimal(this.config.spread).plus(spreadJitter), this.config.digits),
      new Decimal(0.05),
    );
    const nextAsk = roundPrice(nextBid.plus(spread), this.config.digits);

    return {
      symbol: this.config.symbol,
      bid: toPriceNumber(nextBid, this.config.digits),
      ask: toPriceNumber(nextAsk, this.config.digits),
      last: toPriceNumber(nextBid, this.config.digits),
      volume: 1,
      time_msc: timeMsc,
      source: MarketDataProviderType.MOCK,
      digits: this.config.digits,
      sequenceHint: this.tickCounter,
    };
  }
}
