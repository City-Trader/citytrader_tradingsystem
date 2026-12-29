import { DataQualityStatus, OhlcCandle } from '@bui-help/shared-types';
import Decimal from 'decimal.js';
import {
  calculateAtr,
  calculateEma,
  calculateRollingHighLow,
  calculateRsi,
  calculateSma,
  calculateTrueRange,
  updateAtrNext,
  updateEmaNext,
} from '../indicators';

function makeBars(closes: number[], spread = 2): OhlcCandle[] {
  return closes.map((c, idx) => ({
    time: 1760000000 + idx * 300,
    open: c - 0.5,
    high: c + spread,
    low: c - spread,
    close: c,
    volume: 100,
    isClosed: true,
  }));
}

describe('indicators (deterministic Decimal math)', () => {
  it('returns UNAVAILABLE during warm-up and deterministic values once satisfied', () => {
    const short = makeBars([10, 12, 14]);
    expect(calculateSma(short, 5, 2).status).toBe(DataQualityStatus.UNAVAILABLE);
    expect(calculateEma(short, 5, 2).status).toBe(DataQualityStatus.UNAVAILABLE);
    expect(calculateAtr(short, 3, 2).status).toBe(DataQualityStatus.UNAVAILABLE);
    expect(calculateRsi(short, 3).status).toBe(DataQualityStatus.UNAVAILABLE);

    const bars = makeBars([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(calculateSma(bars, 5, 2).value?.toFixed(2)).toBe('17.00');
    expect(calculateRsi(bars, 5).value?.toFixed(2)).toBe('100.00'); // Pure uptrend
    expect(calculateRollingHighLow(bars, 4, 2).extra).toMatchObject({
      high: 21,
      low: 14,
      mid: 17.5,
    });
  });

  it('matches incremental EMA and ATR updates exactly and excludes unclosed bars by default', () => {
    const bars = makeBars([100, 102, 101, 105, 107, 106, 110]);
    const fullPrevEma = calculateEma(bars.slice(0, 6), 3, 4).value!;
    const incEma = updateEmaNext(fullPrevEma, new Decimal(bars[6].close), 3);
    const fullEma = calculateEma(bars, 3, 4).value!;
    expect(incEma.toDecimalPlaces(2).toFixed(2)).toBe(fullEma.toDecimalPlaces(2).toFixed(2));

    const prevAtr = calculateAtr(bars.slice(0, 6), 3, 4).value!;
    const tr = calculateTrueRange(bars[6], new Decimal(bars[5].close));
    const incAtr = updateAtrNext(prevAtr, tr, 3);
    const fullAtr = calculateAtr(bars, 3, 4).value!;
    expect(incAtr.toDecimalPlaces(2).toFixed(2)).toBe(fullAtr.toDecimalPlaces(2).toFixed(2));

    // Appending an open unclosed candle must NOT alter confirmed closed-bar indicator output (no repainting).
    const withOpen = [...bars, { time: 1760009999, open: 110, high: 999, low: 1, close: 500, volume: 1, isClosed: false }];
    expect(calculateSma(withOpen, 3, 2).value?.toFixed(2)).toBe(calculateSma(bars, 3, 2).value?.toFixed(2));
  });

  it('handles out-of-order inputs deterministically and flat RSI = 50', () => {
    const flat = makeBars([50, 50, 50, 50, 50, 50], 0);
    expect(calculateRsi(flat, 4).value?.toFixed(2)).toBe('50.00');

    const asc = makeBars([10, 20, 30, 40, 50]);
    const shuffled = [asc[3], asc[0], asc[4], asc[2], asc[1]];
    expect(calculateEma(shuffled, 3, 2).value?.toFixed(4)).toBe(calculateEma(asc, 3, 2).value?.toFixed(4));
  });
});
