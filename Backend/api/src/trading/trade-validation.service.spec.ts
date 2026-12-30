import { ErrorCode, PositionSide } from '@bui-help/shared-types';
import { TradeValidationService } from './trade-validation.service';

describe('TradeValidationService', () => {
  const service = new TradeValidationService();
  const xauSpec = {
    digits: 2,
    point: '0.01',
    tickSize: '0.01',
    stopsLevelPoints: 30, // 0.30 USD distance
    freezeLevelPoints: 10, // 0.10 USD freeze zone
    minLot: '0.01',
    maxLot: '100',
    lotStep: '0.01',
  };

  it('accepts valid BUY SL/TP outside stopsLevel and rounds to digits', () => {
    const res = service.validateStops({
      side: PositionSide.BUY,
      currentBid: 3636.0,
      currentAsk: 3636.3,
      stopLoss: 3630.004,
      takeProfit: 3645.126,
      existingStopLoss: null,
      existingTakeProfit: null,
      spec: xauSpec,
    });
    expect(res.valid).toBe(true);
    expect(res.normalizedSl).toBe('3630.00');
    expect(res.normalizedTp).toBe('3645.13');
  });

  it('rejects BUY SL/TP violating stopsLevel', () => {
    const res = service.validateStops({
      side: PositionSide.BUY,
      currentBid: 3636.0,
      currentAsk: 3636.3,
      stopLoss: 3635.9, // Only 0.10 below bid (< 0.30)
      takeProfit: 3636.2, // Only 0.20 above bid (< 0.30)
      existingStopLoss: null,
      existingTakeProfit: null,
      spec: xauSpec,
    });
    expect(res.valid).toBe(false);
    expect(res.errorCode).toBe(ErrorCode.INVALID_STOPS_LEVEL);
    expect(res.errors.length).toBe(2);
  });

  it('rejects SELL SL/TP violating stopsLevel', () => {
    const res = service.validateStops({
      side: PositionSide.SELL,
      currentBid: 3636.0,
      currentAsk: 3636.3,
      stopLoss: 3636.5, // Only 0.20 above ask (< 0.30)
      takeProfit: 3636.1, // Only 0.20 below ask (< 0.30)
      existingStopLoss: null,
      existingTakeProfit: null,
      spec: xauSpec,
    });
    expect(res.valid).toBe(false);
    expect(res.errorCode).toBe(ErrorCode.INVALID_STOPS_LEVEL);
  });

  it('rejects modifications when existing stop sits inside freeze level', () => {
    const res = service.validateStops({
      side: PositionSide.BUY,
      currentBid: 3636.0,
      currentAsk: 3636.3,
      stopLoss: 3630.0,
      takeProfit: undefined,
      existingStopLoss: '3635.95', // Within 0.10 freeze zone
      existingTakeProfit: null,
      spec: xauSpec,
    });
    expect(res.valid).toBe(false);
    expect(res.errorCode).toBe(ErrorCode.FREEZE_LEVEL_VIOLATION);
  });

  it('validates partial close volume against min/max/step and open position size', () => {
    expect(
      service.validateCloseVolume({ requestedVolume: 0.05, positionVolume: '0.10', spec: xauSpec })
        .valid,
    ).toBe(true);
    expect(
      service.validateCloseVolume({ requestedVolume: 0.15, positionVolume: '0.10', spec: xauSpec })
        .valid,
    ).toBe(false);
    expect(
      service.validateCloseVolume({ requestedVolume: 0.015, positionVolume: '0.10', spec: xauSpec })
        .valid,
    ).toBe(false);
    expect(
      service.validateCloseVolume({ requestedVolume: 0, positionVolume: '0.10', spec: xauSpec })
        .valid,
    ).toBe(false);
  });

  it('computes breakeven SL correctly for BUY and SELL', () => {
    expect(
      service.computeBreakevenStop({
        side: PositionSide.BUY,
        openPrice: '3625.00',
        offsetPoints: 20,
        spec: xauSpec,
      }),
    ).toBe(3625.2);
    expect(
      service.computeBreakevenStop({
        side: PositionSide.SELL,
        openPrice: '3642.00',
        offsetPoints: 20,
        spec: xauSpec,
      }),
    ).toBe(3641.8);
  });
});
