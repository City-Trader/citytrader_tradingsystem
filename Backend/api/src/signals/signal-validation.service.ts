import {
  ErrorCode,
  SignalDirection,
  SymbolSpecDto,
} from '@bui-help/shared-types';
import { validateSignalGeometry } from '@bui-help/trading-core';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { SignalCandidatePayload } from '../strategies/providers/strategy-provider.interface';

@Injectable()
export class SignalValidationService {
  public validateCandidateOrThrow(candidate: SignalCandidatePayload, spec: SymbolSpecDto): void {
    if (
      candidate.direction !== SignalDirection.BUY &&
      candidate.direction !== SignalDirection.SELL
    ) {
      throw new AppException(
        ErrorCode.INVALID_SIGNAL_GEOMETRY,
        `Signal direction must be BUY or SELL (received ${candidate.direction}).`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const res = validateSignalGeometry({
      direction: candidate.direction,
      entryPrice: candidate.entryPrice,
      entryLow: candidate.entryLow ?? null,
      entryHigh: candidate.entryHigh ?? null,
      stopLoss: candidate.stopLoss,
      tp1: candidate.tp1,
      tp2: candidate.tp2 ?? null,
      tickSize: spec.tickSize,
    });

    if (!res.valid) {
      throw new AppException(
        ErrorCode.INVALID_SIGNAL_GEOMETRY,
        res.reason ?? 'Invalid signal TP/SL geometry.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }
}
