import {
  ConnectionState,
  MarketCandleCorrectedEvent,
  MarketDataProviderType,
  MarketStatus,
  PriceBasis,
  Timeframe,
} from '@bui-help/shared-types';
import {
  calculateAtr,
  calculateEma,
  calculateRsi,
  calculateSma,
  computeKeyLevels,
} from '@bui-help/trading-core';
import {
  buildMetaRpcTradingSession,
  mapMetaRpcSymbolSpec,
} from '../broker/metarpc/metarpc-symbol.mapper';
import { StrategyExecutorService } from '../signals/strategy-executor.service';

describe('Market data accuracy: source labels, key-level/indicator propagation, and signal dedupe', () => {
  it('never emits mock session labels for METARPC real broker symbol specs', () => {
    const unconfirmed = buildMetaRpcTradingSession('MetaQuotes-Demo', null);
    expect(unconfirmed.description?.toLowerCase()).not.toContain('mock');
    expect(unconfirmed.description?.toLowerCase()).toContain('not confirmed');

    const confirmed = mapMetaRpcSymbolSpec(
      {
        name: 'XAUUSD',
        digits: 2,
        point: 0.01,
        bid: 3590,
        ask: 3590.15,
        spread: 15,
        contractSize: 100,
        tickSize: 0.01,
        tickValue: 1,
        volumeMin: 0.01,
        volumeMax: 100,
        volumeStep: 0.01,
        exists: true,
      },
      'XAUUSD',
      'MetaQuotes-Demo',
      { from: '1970-01-01T00:00:00Z', to: '1970-01-01T23:00:00Z', utcServerShiftMinutes: 120 },
    );
    expect(confirmed.provider).toBe(MarketDataProviderType.METARPC);
    expect(confirmed.isMockSpec).toBe(false);
    expect(confirmed.tradingSessions.description).toContain('MetaQuotes-Demo');
    expect(confirmed.tradingSessions.description).toContain('00:00-23:00');
    expect(confirmed.tradingSessions.description?.toLowerCase()).not.toContain('mock');
    expect(confirmed.tradingSessions.dailyBreakStartHourUtc).toBe(21);
    expect(confirmed.tradingSessions.dailyBreakEndHourUtc).toBe(22);
  });

  it('propagates reconciled candle corrections to PDH/PDL/MLP/Daily Open and SMA/EMA/ATR/RSI', () => {
    const session = buildMetaRpcTradingSession('MetaQuotes-Demo', {
      from: '1970-01-01T00:00:00Z',
      to: '1970-01-01T23:00:00Z',
      utcServerShiftMinutes: 120,
    });
    const prevStart = Date.UTC(2026, 11, 27, 22, 0, 0); // 2026-12-28 broker day
    const curStart = Date.UTC(2026, 11, 28, 22, 0, 0); // 2026-12-29 broker day
    const mkBars = (baseClose: number, curOpen: number, barHigh = 3620, barLow = 3580) => [
      ...Array.from({ length: 20 }, (_, i) => ({
        time: Math.floor((prevStart + i * 300_000) / 1000),
        open: 3600,
        high: barHigh,
        low: barLow,
        close: baseClose,
        volume: 100,
        isClosed: true,
      })),
      {
        time: Math.floor(curStart / 1000),
        open: curOpen,
        high: curOpen + 2,
        low: curOpen - 2,
        close: curOpen + 1,
        volume: 200,
        isClosed: true,
      },
    ];

    const wrong = mkBars(3591.33, 3591.27, 3620, 3580);
    const corrected = mkBars(3590.58, 3588.82, 3624, 3578);

    const klBefore = computeKeyLevels({
      candles: wrong,
      digits: 2,
      session,
      referenceTimeMsc: curStart + 3600_000,
      minPreviousSessionBars: 10,
    });
    const klAfter = computeKeyLevels({
      candles: corrected,
      digits: 2,
      session,
      referenceTimeMsc: curStart + 3600_000,
      minPreviousSessionBars: 10,
    });
    expect(klBefore.currentSession?.open).toBe(3591.27);
    expect(klAfter.currentSession?.open).toBe(3588.82);
    expect(klAfter.previousSession?.high).toBe(3624);
    expect(klAfter.previousSession?.low).toBe(3578);
    expect(klAfter.previousSession?.midLevel).toBe(3601);

    expect(calculateSma(corrected, 20, 2, false).value).not.toEqual(
      calculateSma(wrong, 20, 2, false).value,
    );
    expect(calculateEma(corrected, 20, 2, false).value).not.toEqual(
      calculateEma(wrong, 20, 2, false).value,
    );
    expect(calculateAtr(corrected, 14, 2, false).value).not.toEqual(
      calculateAtr(wrong, 14, 2, false).value,
    );
    expect(calculateRsi(corrected, 14, false).value).not.toBeNull();
  });

  it('never re-evaluates strategies or creates duplicate signals on reconciliation events', async () => {
    const getActiveStrategies = jest.fn(async () => [{ id: 's1' }]);
    const exec = new StrategyExecutorService(
      { signalEvalOnCandleCloseOnly: true, quoteStaleMs: 15_000 } as never,
      { getActiveStrategies } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { subscribe: jest.fn(), unsubscribe: jest.fn() } as never,
    );

    const out = await exec.evaluateCandleEvent({
      symbol: 'XAUUSD',
      timeframe: Timeframe.M5,
      sequence: 99,
      isClosed: true,
      isReconciliation: true,
      source: MarketDataProviderType.METARPC,
      marketStatus: MarketStatus.OPEN,
      connectionState: ConnectionState.LIVE,
      isSimulated: false,
      priceBasis: PriceBasis.BID,
      candle: {
        time: 1798546500,
        open: 3590.32,
        high: 3591.81,
        low: 3588.49,
        close: 3590.58,
        volume: 745,
        isClosed: true,
        isReconciled: true,
      },
    });
    expect(out).toEqual([]);
    expect(getActiveStrategies).not.toHaveBeenCalled();

    // Ensure MarketCandleCorrectedEvent type contract compiles cleanly.
    const corrEvt: MarketCandleCorrectedEvent = {
      symbol: 'XAUUSD',
      timeframe: Timeframe.M5,
      source: MarketDataProviderType.METARPC,
      brokerServer: 'MetaQuotes-Demo',
      priceBasis: PriceBasis.BID,
      reason: 'BROKER_HISTORY_RECONCILIATION',
      previous: { time: 1798546500, open: 3590.32, high: 3591.81, low: 3588.49, close: 3591.33, volume: 717, isClosed: true },
      corrected: { time: 1798546500, open: 3590.32, high: 3591.81, low: 3588.49, close: 3590.58, volume: 745, isClosed: true, isReconciled: true },
      diffs: [{ field: 'close', generated: 3591.33, reference: 3590.58, diff: 0.75 }],
      reconciledAt: new Date().toISOString(),
    };
    expect(corrEvt.reason).toBe('BROKER_HISTORY_RECONCILIATION');
  });
});
