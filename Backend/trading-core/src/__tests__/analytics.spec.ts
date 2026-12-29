import {
  aggregatePartialCloseDeals,
  calculateClosedTradeAnalytics,
  ClosedTradeInput,
  normalizeTradeNetProfit,
  sanitizeCsvCell,
} from '../analytics';

function makeTrade(overrides: Partial<ClosedTradeInput>): ClosedTradeInput {
  return {
    id: 't1',
    symbol: 'XAUUSD',
    direction: 'BUY',
    strategyId: 'STRAT_A',
    source: 'MANUAL',
    accountCurrency: 'USD',
    isSimulated: false,
    closedAt: '2026-12-20T10:00:00.000Z',
    grossProfit: null,
    commission: '-7.00',
    swap: '0.00',
    otherFees: '0.00',
    netProfit: null,
    initialRiskAmount: '100.00',
    sessionLabel: 'LONDON',
    ...overrides,
  };
}

describe('trading-core closed-trade analytics', () => {
  it('returns honest empty state for zero closed trades', () => {
    const res = calculateClosedTradeAnalytics([]);
    expect(res.overview.totalClosedTrades).toBe(0);
    expect(res.overview.completeness).toBe('EMPTY');
    expect(res.overview.winRatePercent).toBeNull();
    expect(res.overview.profitFactor).toBeNull();
    expect(res.overview.profitFactorReason).toBe('NO_CLOSED_TRADES');
    expect(res.overview.trueEquityDrawdown).toBeNull();
    expect(res.pnlCurve).toEqual([]);
  });

  it('computes exact hand-calculated metrics including breakeven in denominator, streaks, and drawdown', () => {
    const trades: ClosedTradeInput[] = [
      // +200 gross - 7 comm = +193 net (R = +1.93)
      makeTrade({ id: 't1', closedAt: '2026-12-20T08:00:00Z', grossProfit: '200', commission: '-7', swap: '0', initialRiskAmount: '100' }),
      // +107 gross - 7 comm = +100 net (R = +1.00) -> cum 293, peak 293
      makeTrade({ id: 't2', closedAt: '2026-12-20T09:00:00Z', grossProfit: '107', commission: '-7', swap: '0', initialRiskAmount: '100' }),
      // -150 authoritative netProfit (must NOT double-deduct -7 comm!) -> cum 143, dd 150
      makeTrade({ id: 't3', closedAt: '2026-12-21T14:00:00Z', netProfit: '-150', commission: '-7', swap: '-2', initialRiskAmount: '100', direction: 'SELL', sessionLabel: 'NEW_YORK' }),
      // 0 breakeven -> cum 143, breaks loss streak
      makeTrade({ id: 't4', closedAt: '2026-12-21T15:00:00Z', netProfit: '0', initialRiskAmount: null, strategyId: 'STRAT_B' }),
      // -50 authoritative net -> cum 93, dd 200
      makeTrade({ id: 't5', closedAt: '2026-12-22T02:00:00Z', netProfit: '-50', initialRiskAmount: '50', sessionLabel: 'ASIA' }),
    ];

    const res = calculateClosedTradeAnalytics(trades, {
      targetCurrency: 'USD',
      startingBalance: '1000',
      asOf: '2026-12-29T00:00:00Z',
    });

    // 2 wins, 2 losses, 1 breakeven => 5 total; winRate = 2/5*100 = 40.00%
    expect(res.overview.totalClosedTrades).toBe(5);
    expect(res.overview.winningTrades).toBe(2);
    expect(res.overview.losingTrades).toBe(2);
    expect(res.overview.breakevenTrades).toBe(1);
    expect(res.overview.winRatePercent).toBe('40.00');
    expect(res.overview.lossRatePercent).toBe('40.00');

    // Gross win = 193 + 100 = 293; Gross loss = -200; Net = 93
    expect(res.overview.totalGrossProfit).toBe('293.0000');
    expect(res.overview.totalGrossLoss).toBe('-200.0000');
    expect(res.overview.totalNetProfit).toBe('93.0000');
    // Profit factor = 293 / 200 = 1.4650
    expect(res.overview.profitFactor).toBe('1.4650');
    expect(res.overview.averageWinningTrade).toBe('146.5000');
    expect(res.overview.averageLosingTrade).toBe('-100.0000');
    expect(res.overview.monetaryExpectancy).toBe('18.6000');

    // R multiples: t1=+1.93, t2=+1.00, t3=-1.50, t4=null, t5=-1.00 => sum=0.43 / 4 = 0.1075
    expect(res.overview.rSampleSize).toBe(4);
    expect(res.overview.averageRMultiple).toBe('0.1075');
    expect(res.overview.rExpectancy).toBe('0.1075');

    // Peak cum = 293, trough cum = 93 => maxRealizedDd = 200.0000
    expect(res.overview.maxRealizedPnlDrawdown).toBe('200.0000');
    // Balance peak = 1293, balance trough = 1093 => 200/1293*100 = 15.4679 -> 15.47%
    expect(res.overview.maxBalanceDrawdownAmount).toBe('200.0000');
    expect(res.overview.maxBalanceDrawdownPercent).toBe('15.47');
    expect(res.overview.trueEquityDrawdown).toBeNull();

    expect(res.overview.maxConsecutiveWins).toBe(2);
    expect(res.overview.maxConsecutiveLosses).toBe(1);
    expect(res.daily.map((d) => d.key)).toEqual(['2026-12-20', '2026-12-21', '2026-12-22']);
    expect(res.directions.map((d) => d.key)).toEqual(['BUY', 'SELL']);
    expect(res.strategies.map((s) => s.key)).toEqual(['STRAT_A', 'STRAT_B']);
  });

  it('returns null profitFactor (never Infinity) when there are zero loss trades', () => {
    const res = calculateClosedTradeAnalytics([
      makeTrade({ id: 'w1', netProfit: '120' }),
    ]);
    expect(res.overview.profitFactor).toBeNull();
    expect(res.overview.profitFactorReason).toBe('ZERO_LOSS_TRADES');
  });

  it('converts USC to USD exactly once (1 USD = 100 USC) and marks unknown FX currencies PARTIAL', () => {
    const res = calculateClosedTradeAnalytics(
      [
        makeTrade({ id: 'usd1', accountCurrency: 'USD', netProfit: '10.00' }),
        makeTrade({ id: 'usc1', accountCurrency: 'USC', netProfit: '500.00' }), // = 5.00 USD
        makeTrade({ id: 'jpy1', accountCurrency: 'JPY', netProfit: '1000' }), // unconfigured rate
      ],
      { targetCurrency: 'USD' },
    );
    expect(res.overview.totalNetProfit).toBe('15.0000');
    expect(res.overview.totalClosedTrades).toBe(2);
    expect(res.overview.mixedCurrenciesDetected).toBe(true);
    expect(res.overview.unconvertedCurrencies).toEqual(['JPY']);
    expect(res.overview.completeness).toBe('PARTIAL');
  });

  it('does not double-count fees when netProfit is already authoritative', () => {
    const norm = normalizeTradeNetProfit(
      makeTrade({ grossProfit: '100', commission: '-7', swap: '-3', netProfit: '90' }),
    );
    expect(norm.netProfit.toFixed(2)).toBe('90.00');
  });

  it('neutralizes CSV formula injection payloads and aggregates partial-close legs', () => {
    expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(sanitizeCsvCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvCell('-100.00')).toBe("'-100.00");
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell('XAUUSD')).toBe('XAUUSD');

    const agg = aggregatePartialCloseDeals([
      {
        positionKey: 'POS-99',
        symbol: 'XAUUSD',
        direction: 'BUY',
        volume: '0.40',
        grossProfit: '80',
        commission: '-2.80',
        swap: '0',
        closedAt: '2026-12-20T10:00:00Z',
      },
      {
        positionKey: 'POS-99',
        symbol: 'XAUUSD',
        direction: 'BUY',
        volume: '0.60',
        grossProfit: '120',
        commission: '-4.20',
        swap: '-1.00',
        closedAt: '2026-12-20T11:00:00Z',
      },
    ]);
    expect(agg).toHaveLength(1);
    expect(agg[0].totalVolume).toBe('1.0000');
    expect(agg[0].netProfit).toBe('192.0000');
    expect(agg[0].legCount).toBe(2);
  });
});
