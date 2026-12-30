import { RiskCalculationMode } from '@bui-help/shared-types';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class RiskEstimateDto {
  @ApiProperty({ example: 'XAUUSD' })
  @IsString()
  symbol!: string;

  @ApiProperty({ enum: ['BUY', 'SELL'], example: 'BUY' })
  @IsIn(['BUY', 'SELL'])
  direction!: 'BUY' | 'SELL';

  @ApiProperty({ enum: RiskCalculationMode, example: RiskCalculationMode.RISK_PERCENTAGE })
  @IsEnum(RiskCalculationMode)
  mode!: RiskCalculationMode;

  @ApiProperty({ example: '3640.00' })
  @IsNumberString()
  entryPrice!: string;

  @ApiProperty({ example: '3635.00' })
  @IsNumberString()
  stopLossPrice!: string;

  @ApiPropertyOptional({ example: '3647.50' })
  @IsOptional()
  @IsNumberString()
  tp1Price?: string;

  @ApiPropertyOptional({ example: '3650.00' })
  @IsOptional()
  @IsNumberString()
  tp2Price?: string;

  @ApiProperty({ example: '20000.00' })
  @IsNumberString()
  accountEquity!: string;

  @ApiProperty({ enum: ['USD', 'USC'], example: 'USC' })
  @IsIn(['USD', 'USC'])
  accountCurrency!: 'USD' | 'USC';

  @ApiProperty({
    example: true,
    description: 'Explicit confirmation of account currency units (never inferred from symbol suffix or login ID).',
  })
  @IsBoolean()
  accountCurrencyConfirmed!: boolean;

  @ApiPropertyOptional({ enum: ['MANUAL', 'SIMULATED_FIXTURE'], default: 'MANUAL' })
  @IsOptional()
  @IsIn(['MANUAL', 'SIMULATED_FIXTURE'])
  accountEquitySource?: 'MANUAL' | 'SIMULATED_FIXTURE';

  @ApiPropertyOptional({ example: '0.50' })
  @IsOptional()
  @IsNumberString()
  riskPercentage?: string;

  @ApiPropertyOptional({ example: '100.00' })
  @IsOptional()
  @IsNumberString()
  fixedRiskAmount?: string;

  @ApiPropertyOptional({ example: '0.01' })
  @IsOptional()
  @IsNumberString()
  lotSize?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  includeSpreadCost?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  includeCommission?: boolean;

  @ApiPropertyOptional({
    description: 'Required when profitCurrency differs from accountCurrency (outside confirmed USD/USC peg).',
  })
  @IsOptional()
  @IsNumberString()
  conversionRateToAccount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  conversionRateSource?: string;
}

export class AverageEntryPositionDto {
  @ApiProperty({ example: 'XAUUSD' })
  @IsString()
  symbol!: string;

  @ApiProperty({ enum: ['BUY', 'SELL'] })
  @IsIn(['BUY', 'SELL'])
  direction!: 'BUY' | 'SELL';

  @ApiProperty({ example: '0.10' })
  @IsNumberString()
  volume!: string;

  @ApiProperty({ example: '3630.00' })
  @IsNumberString()
  entryPrice!: string;

  @ApiPropertyOptional({ example: '100' })
  @IsOptional()
  @IsNumberString()
  contractSize?: string;
}

export class AverageEntryRequestDto {
  @ApiProperty({ type: [AverageEntryPositionDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => AverageEntryPositionDto)
  positions!: AverageEntryPositionDto[];
}
