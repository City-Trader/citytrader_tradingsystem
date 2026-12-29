import {
  AverageEntryGroupDto,
  AverageEntryPositionInput,
  ErrorCode,
} from '@bui-help/shared-types';
import {
  RiskCalcInput,
  RiskCalcOutput,
  calculatePositionRisk,
  calculateWeightedAverageEntry,
} from '@bui-help/trading-core';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';

@Injectable()
export class PositionSizingService {
  public estimate(input: RiskCalcInput): RiskCalcOutput {
    try {
      return calculatePositionRisk(input);
    } catch (error) {
      throw new AppException(
        ErrorCode.RISK_INVALID_INPUT,
        error instanceof Error ? error.message : 'Invalid risk calculation parameters.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  public averageEntry(positions: readonly AverageEntryPositionInput[]): AverageEntryGroupDto[] {
    try {
      return calculateWeightedAverageEntry(positions);
    } catch (error) {
      throw new AppException(
        ErrorCode.RISK_INVALID_INPUT,
        error instanceof Error ? error.message : 'Invalid position average entry parameters.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}
