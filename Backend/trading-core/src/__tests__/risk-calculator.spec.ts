import { RiskCalculationMode, RiskCalculationStatus } from '@bui-help/shared-types';
import Decimal from 'decimal.js';
import {
  calculatePositionRisk,
  calculateWeightedAverageEntry,
  evaluateOhlcTriggerOutcome,
  validateSignalGeometry,
} from '../risk-calculator';

const BASE_GOLD_SPEC = {
  tickSize: '0.01',
  lossTickValueInQuote: '1.00', // $1 per 0.01 tick per 1.00 lot (100 oz contract mock spec)
  minLot: '0.01',
  maxLot: '100',
  lotStep: '0.01',
};

describe('risk-calculator, geometry, OHLC trigger & average entry', () => {
  it('calculates USD percentage risk and rounds lot size strictly DOWN to lotStep', () => {
    const res = calculatePositionRisk({
      direction: 'BUY',
      mode: RiskCalculationMode.RISK_PERCENTAGE,
      entryPrice: '3640.00',
      stopLossPrice: '3635.00', // 500 ticks -> $500 loss per lot
      tp1Price: '3647.50', // R:R 1.50
      tp2Price: '3650.00', // R:R 2.00
      accountEquity: '1000.00',
      accountCurrency: 'USD',
      riskPercentage: '1.0', // $10 budget -> rawLot 0.02
      quoteToAccountRate: '1',
      accountToUsdRate: '1',
      ...BASE_GOLD_SPEC,
    });
    expect(res.status).toBe(RiskCalculationStatus.ESTIMATED);
    expect(res.riskBudget).toBe('10.0000');
    expect(res.rawLotSize).toBe('0.0200');
    expect(res.normalizedLotSize).toBe('0.02');
    expect(res.estimatedRisk).toBe('10.0000');
    expect(res.riskRewardTp1).toBe('1.50');
    expect(res.riskRewardTp2).toBe('2.00');
  });

  it('supports confirmed USC cent accounts and NEVER rounds up below minLot', () => {
    // 20,000 USC ($200 USD), 0.5% risk = 100 USC ($1.00 USD).
    // SL distance = $5.00 => 500 ticks => $500 = 50,000 USC per lot => rawLot = 0.002 (< 0.01 minLot).
    const belowMin = calculatePositionRisk({
      direction: 'BUY',
      mode: RiskCalculationMode.RISK_PERCENTAGE,
      entryPrice: '3640.00',
      stopLossPrice: '3635.00',
      accountEquity: '20000.00',
      accountCurrency: 'USC',
      riskPercentage: '0.5',
      quoteToAccountRate: '100',
      accountToUsdRate: '0.01',
      ...BASE_GOLD_SPEC,
    });
    expect(belowMin.status).toBe(RiskCalculationStatus.BELOW_MIN_LOT);
    expect(belowMin.normalizedLotSize).toBe('0.00');
    expect(belowMin.estimatedRisk).toBe('0.0000');

    // Fixed risk 10,000 USC ($100 USD) on $5.00 stop (50,000 USC/lot) => 0.20 lot.
    const okUsc = calculatePositionRisk({
      direction: 'SELL',
      mode: RiskCalculationMode.FIXED_RISK_AMOUNT,
      entryPrice: '3635.00',
      stopLossPrice: '3640.00',
      accountEquity: '20000.00',
      accountCurrency: 'USC',
      fixedRiskAmount: '10000.00',
      quoteToAccountRate: '100',
      accountToUsdRate: '0.01',
      includeSpreadCost: true,
      spreadPoints: '30',
      pointSize: '0.01',
      includeCommission: true,
      commissionPerLotInAccount: '700', // 700 USC = $7/lot
      ...BASE_GOLD_SPEC,
    });
    expect(okUsc.status).toBe(RiskCalculationStatus.ESTIMATED);
    expect(okUsc.normalizedLotSize).toBe('0.18'); // 10000 / (50000 + 3000 + 700) = 0.1862 -> floor 0.18
    expect(Number(okUsc.estimatedRisk)).toBeLessThanOrEqual(10000);
    expect(Number(okUsc.estimatedRiskUsd)).toBeCloseTo(Number(okUsc.estimatedRisk) * 0.01, 3);
  });

  it('caps at maxLot and rejects invalid inputs cleanly', () => {
    const capped = calculatePositionRisk({
      direction: 'BUY',
      mode: RiskCalculationMode.FIXED_RISK_AMOUNT,
      entryPrice: '3640.00',
      stopLossPrice: '3639.00',
      accountEquity: '1000000',
      accountCurrency: 'USD',
      fixedRiskAmount: '50000',
      quoteToAccountRate: '1',
      accountToUsdRate: '1',
      ...BASE_GOLD_SPEC,
      maxLot: '10',
    });
    expect(capped.status).toBe(RiskCalculationStatus.EXCEEDS_MAX_LOT);
    expect(capped.normalizedLotSize).toBe('10.00');

    expect(() =>
      calculatePositionRisk({
        direction: 'BUY',
        mode: RiskCalculationMode.RISK_PERCENTAGE,
        entryPrice: '3640.00',
        stopLossPrice: '3640.00',
        accountEquity: '1000',
        accountCurrency: 'USD',
        riskPercentage: '1',
        quoteToAccountRate: '1',
        accountToUsdRate: '1',
        ...BASE_GOLD_SPEC,
      }),
    ).toThrow();
  });

  it('validates BUY/SELL TP/SL geometry and enforces AMBIGUOUS OHLC policy', () => {
    expect(
      validateSignalGeometry({
        direction: 'BUY',
        entryPrice: '3640.00',
        stopLoss: '3635.00',
        tp1: '3645.00',
        tp2: '3650.00',
        tickSize: '0.01',
      }).valid,
    ).toBe(true);
    expect(
      validateSignalGeometry({
        direction: 'BUY',
        entryPrice: '3640.00',
        stopLoss: '3642.00',
        tp1: '3645.00',
        tickSize: '0.01',
      }).valid,
    ).toBe(false);
    expect(
      validateSignalGeometry({
        direction: 'SELL',
        entryPrice: '3640.00',
        stopLoss: '3645.00',
        tp1: '3635.00',
        tp2: '3630.00',
        tickSize: '0.01',
      }).valid,
    ).toBe(true);
    expect(
      validateSignalGeometry({
        direction: 'BUY',
        entryPrice: '3640.005',
        stopLoss: '3635.00',
        tp1: '3645.00',
        tickSize: '0.01',
      }).valid,
    ).toBe(false);

    // Same OHLC bar touches both SL and TP1 -> MUST return AMBIGUOUS!
    const ambig = evaluateOhlcTriggerOutcome({
      direction: 'BUY',
      bar: { time: 1, open: 3640, high: 3650, low: 3630, close: 3648, volume: 100, isClosed: true },
      stopLoss: new Decimal('3635'),
      tp1: new Decimal('3645'),
    });
    expect(ambig).toBe('AMBIGUOUS');
  });

  it('computes weighted average entry separately for BUY and SELL groups', () => {
    const groups = calculateWeightedAverageEntry([
      { symbol: 'XAUUSD', direction: 'BUY', volume: '0.10', entryPrice: '3630.00', contractSize: '100' },
      { symbol: 'XAUUSD', direction: 'BUY', volume: '0.30', entryPrice: '3650.00', contractSize: '100' },
      { symbol: 'XAUUSD', direction: 'SELL', volume: '0.20', entryPrice: '3660.00', contractSize: '100' },
    ]);
    expect(groups).toHaveLength(2);
    const buy = groups.find((g) => g.direction === 'BUY')!;
    expect(buy.totalVolume).toBe('0.4000');
    expect(buy.weightedAverageEntry).toBe('3645.00000');
    const sell = groups.find((g) => g.direction === 'SELL')!;
    expect(sell.weightedAverageEntry).toBe('3660.00000');
  });

  it('matches independent hand-computed reference values for 5-digit FX, LOT_SIZE_ESTIMATE, and rejects NaN/Infinity', () => {
    // Hand-computed EURUSD reference:
    // equity = 10,000 USD, riskPct = 2% => riskBudget = $200
    // entry = 1.10000, SL = 1.09750 => stopDistance = 0.00250 = 250 ticks (tickSize 0.00001)
    // tickValue = $1.00 / tick / lot => priceLossPerLot = $250
    // spreadPoints = 10, pointSize = 0.00001 => spread = $10/lot (included ONCE)
    // commission = $5/lot => totalLossPerLot = $265
    // rawLot = 200 / 265 = 0.754716...
    // minLot = 0.05, lotStep = 0.05 => floor((0.754716 - 0.05)/0.05) = 14 => 0.05 + 14*0.05 = 0.75 lot
    // recalculated estimatedRisk = 0.75 * 265 = $198.7500 (strictly <= $200 budget!)
    const fxRef = calculatePositionRisk({
      direction: 'BUY',
      mode: RiskCalculationMode.RISK_PERCENTAGE,
      entryPrice: '1.10000',
      stopLossPrice: '1.09750',
      tp1Price: '1.10500', // R:R = 0.00500 / 0.00250 = 2.00
      accountEquity: '10000',
      accountCurrency: 'USD',
      riskPercentage: '2',
      tickSize: '0.00001',
      lossTickValueInQuote: '1.00',
      quoteToAccountRate: '1',
      accountToUsdRate: '1',
      minLot: '0.05',
      maxLot: '50',
      lotStep: '0.05',
      includeSpreadCost: true,
      spreadPoints: '10',
      pointSize: '0.00001',
      includeCommission: true,
      commissionPerLotInAccount: '5',
    });
    expect(fxRef.riskBudget).toBe('200.0000');
    expect(fxRef.tickDistance).toBe('250.00');
    expect(fxRef.spreadCostPerLot).toBe('10.0000');
    expect(fxRef.commissionPerLot).toBe('5.0000');
    expect(fxRef.estimatedTotalLossPerLot).toBe('265.0000');
    expect(fxRef.normalizedLotSize).toBe('0.75');
    expect(fxRef.estimatedRisk).toBe('198.7500');
    expect(fxRef.riskRewardTp1).toBe('2.00');

    // Hand-computed LOT_SIZE_ESTIMATE reference on confirmed USC cent account:
    // entry = 3640, SL = 3638 (200 ticks * $1 = $200 = 20,000 USC / lot), lot = 0.037 -> floor 0.03
    // estimatedRisk = 0.03 * 20,000 = 600.0000 USC = 6.0000 USD
    const lotEst = calculatePositionRisk({
      direction: 'BUY',
      mode: RiskCalculationMode.LOT_SIZE_ESTIMATE,
      entryPrice: '3640.00',
      stopLossPrice: '3638.00',
      accountEquity: '50000.00',
      accountCurrency: 'USC',
      lotSize: '0.037',
      quoteToAccountRate: '100',
      accountToUsdRate: '0.01',
      ...BASE_GOLD_SPEC,
    });
    expect(lotEst.normalizedLotSize).toBe('0.03');
    expect(lotEst.estimatedRisk).toBe('600.0000');
    expect(lotEst.estimatedRiskUsd).toBe('6.0000');

    // Rejects NaN, Infinity, and negative equity cleanly
    for (const badEquity of ['NaN', 'Infinity', '-100']) {
      expect(() =>
        calculatePositionRisk({
          direction: 'BUY',
          mode: RiskCalculationMode.RISK_PERCENTAGE,
          entryPrice: '3640.00',
          stopLossPrice: '3635.00',
          accountEquity: badEquity,
          accountCurrency: 'USD',
          riskPercentage: '1',
          quoteToAccountRate: '1',
          accountToUsdRate: '1',
          ...BASE_GOLD_SPEC,
        }),
      ).toThrow();
    }
  });
});
