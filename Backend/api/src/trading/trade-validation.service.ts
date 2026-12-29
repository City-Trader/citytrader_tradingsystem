import {
  ErrorCode,
  PositionSide,
  SymbolSpecDto,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';

export interface StopValidationInput {
  side: PositionSide;
  currentBid: number;
  currentAsk: number;
  stopLoss: number | null | undefined;
  takeProfit: number | null | undefined;
  existingStopLoss: string | null;
  existingTakeProfit: string | null;
  spec: Pick<
    SymbolSpecDto,
    'digits' | 'point' | 'tickSize' | 'stopsLevelPoints' | 'freezeLevelPoints'
  >;
}

export interface StopValidationResult {
  valid: boolean;
  errorCode?: ErrorCode;
  errors: string[];
  normalizedSl: string | null;
  normalizedTp: string | null;
}

@Injectable()
export class TradeValidationService {
  /**
   * Validates broker-style SL/TP geometry, stopsLevel, freezeLevel, and tick precision.
   * For BUY positions: SL < Bid - stopsLevel; TP > Ask + stopsLevel (checks Bid vs Ask conservatively).
   * For SELL positions: SL > Ask + stopsLevel; TP < Bid - stopsLevel.
   */
  public validateStops(input: StopValidationInput): StopValidationResult {
    const errors: string[] = [];
    let errorCode: ErrorCode | undefined;

    const point = new Decimal(input.spec.point);
    const minStopDist = point.times(Math.max(0, input.spec.stopsLevelPoints));
    const freezeDist = point.times(Math.max(0, input.spec.freezeLevelPoints));
    const bid = new Decimal(input.currentBid);
    const ask = new Decimal(input.currentAsk);

    // Freeze level check on existing stops being modified
    if (freezeDist.gt(0)) {
      if (input.stopLoss !== undefined && input.existingStopLoss !== null) {
        const ref = input.side === PositionSide.BUY ? bid : ask;
        if (ref.minus(input.existingStopLoss).abs().lt(freezeDist)) {
          errors.push(
            `Existing Stop Loss ${input.existingStopLoss} is inside broker freeze level (${input.spec.freezeLevelPoints} points).`,
          );
          errorCode = ErrorCode.FREEZE_LEVEL_VIOLATION;
        }
      }
      if (input.takeProfit !== undefined && input.existingTakeProfit !== null) {
        const ref = input.side === PositionSide.BUY ? bid : ask;
        if (ref.minus(input.existingTakeProfit).abs().lt(freezeDist)) {
          errors.push(
            `Existing Take Profit ${input.existingTakeProfit} is inside broker freeze level (${input.spec.freezeLevelPoints} points).`,
          );
          errorCode = ErrorCode.FREEZE_LEVEL_VIOLATION;
        }
      }
    }

    let normalizedSl: string | null = input.existingStopLoss;
    if (input.stopLoss === null) {
      normalizedSl = null;
    } else if (input.stopLoss !== undefined) {
      if (!Number.isFinite(input.stopLoss) || input.stopLoss <= 0) {
        errors.push('Stop Loss must be a finite positive price.');
        errorCode = errorCode ?? ErrorCode.VALIDATION_ERROR;
      } else {
        const sl = new Decimal(input.stopLoss).toDecimalPlaces(
          input.spec.digits,
          Decimal.ROUND_HALF_UP,
        );
        if (input.side === PositionSide.BUY) {
          const maxSl = bid.minus(minStopDist);
          if (sl.gte(maxSl)) {
            errors.push(
              `BUY Stop Loss ${sl.toFixed(input.spec.digits)} must be below ${maxSl.toFixed(input.spec.digits)} (Bid ${bid.toFixed(input.spec.digits)} - ${input.spec.stopsLevelPoints} pts stopsLevel).`,
            );
            errorCode = errorCode ?? ErrorCode.INVALID_STOPS_LEVEL;
          }
        } else {
          const minSl = ask.plus(minStopDist);
          if (sl.lte(minSl)) {
            errors.push(
              `SELL Stop Loss ${sl.toFixed(input.spec.digits)} must be above ${minSl.toFixed(input.spec.digits)} (Ask ${ask.toFixed(input.spec.digits)} + ${input.spec.stopsLevelPoints} pts stopsLevel).`,
            );
            errorCode = errorCode ?? ErrorCode.INVALID_STOPS_LEVEL;
          }
        }
        normalizedSl = sl.toFixed(input.spec.digits);
      }
    }

    let normalizedTp: string | null = input.existingTakeProfit;
    if (input.takeProfit === null) {
      normalizedTp = null;
    } else if (input.takeProfit !== undefined) {
      if (!Number.isFinite(input.takeProfit) || input.takeProfit <= 0) {
        errors.push('Take Profit must be a finite positive price.');
        errorCode = errorCode ?? ErrorCode.VALIDATION_ERROR;
      } else {
        const tp = new Decimal(input.takeProfit).toDecimalPlaces(
          input.spec.digits,
          Decimal.ROUND_HALF_UP,
        );
        if (input.side === PositionSide.BUY) {
          const minTp = bid.plus(minStopDist);
          if (tp.lte(minTp)) {
            errors.push(
              `BUY Take Profit ${tp.toFixed(input.spec.digits)} must be above ${minTp.toFixed(input.spec.digits)} (Bid ${bid.toFixed(input.spec.digits)} + ${input.spec.stopsLevelPoints} pts stopsLevel).`,
            );
            errorCode = errorCode ?? ErrorCode.INVALID_STOPS_LEVEL;
          }
        } else {
          const maxTp = ask.minus(minStopDist);
          if (tp.gte(maxTp)) {
            errors.push(
              `SELL Take Profit ${tp.toFixed(input.spec.digits)} must be below ${maxTp.toFixed(input.spec.digits)} (Ask ${ask.toFixed(input.spec.digits)} - ${input.spec.stopsLevelPoints} pts stopsLevel).`,
            );
            errorCode = errorCode ?? ErrorCode.INVALID_STOPS_LEVEL;
          }
        }
        normalizedTp = tp.toFixed(input.spec.digits);
      }
    }

    return {
      valid: errors.length === 0,
      errorCode,
      errors,
      normalizedSl,
      normalizedTp,
    };
  }

  public validateCloseVolume(params: {
    requestedVolume?: number | null;
    positionVolume: string;
    spec: Pick<SymbolSpecDto, 'minLot' | 'maxLot' | 'lotStep'>;
  }): { valid: boolean; normalizedVolume: string; error?: string } {
    const posVol = new Decimal(params.positionVolume);
    if (params.requestedVolume === undefined || params.requestedVolume === null) {
      return { valid: true, normalizedVolume: posVol.toFixed(2) };
    }
    if (!Number.isFinite(params.requestedVolume) || params.requestedVolume <= 0) {
      return { valid: false, normalizedVolume: '0.00', error: 'Close volume must be positive.' };
    }
    const reqVol = new Decimal(params.requestedVolume);
    const minLot = new Decimal(params.spec.minLot);
    const maxLot = new Decimal(params.spec.maxLot);
    const lotStep = new Decimal(params.spec.lotStep);

    if (reqVol.gt(posVol)) {
      return {
        valid: false,
        normalizedVolume: reqVol.toFixed(2),
        error: `Requested close volume ${reqVol.toFixed(2)} exceeds open position volume ${posVol.toFixed(2)}.`,
      };
    }
    if (reqVol.lt(minLot) || reqVol.gt(maxLot)) {
      return {
        valid: false,
        normalizedVolume: reqVol.toFixed(2),
        error: `Close volume must be between ${minLot.toFixed(2)} and ${maxLot.toFixed(2)}.`,
      };
    }
    const steps = reqVol.minus(minLot).div(lotStep);
    if (!steps.isInteger()) {
      return {
        valid: false,
        normalizedVolume: reqVol.toFixed(2),
        error: `Close volume ${reqVol.toFixed(2)} does not align with lot step ${lotStep.toFixed(2)}.`,
      };
    }
    return { valid: true, normalizedVolume: reqVol.toFixed(2) };
  }

  public computeBreakevenStop(params: {
    side: PositionSide;
    openPrice: string;
    offsetPoints: number;
    spec: Pick<SymbolSpecDto, 'digits' | 'point'>;
  }): number {
    const open = new Decimal(params.openPrice);
    const offset = new Decimal(params.spec.point).times(Math.max(0, params.offsetPoints));
    const be = params.side === PositionSide.BUY ? open.plus(offset) : open.minus(offset);
    return Number(be.toDecimalPlaces(params.spec.digits, Decimal.ROUND_HALF_UP).toFixed(params.spec.digits));
  }

  public isDataStale(quoteTimeMsc: number | undefined | null, maxAgeMs: number): boolean {
    if (!quoteTimeMsc) return false;
    return Date.now() - quoteTimeMsc > maxAgeMs;
  }
}
