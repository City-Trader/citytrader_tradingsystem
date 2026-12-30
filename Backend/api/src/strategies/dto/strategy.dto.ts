import {
  StrategyExecutionMode,
  Timeframe,
} from '@bui-help/shared-types';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateStrategyDto {
  @ApiProperty({ example: 'bui-help-custom-v1' })
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9_-]+$/)
  code!: string;

  @ApiProperty({ example: '1.0.0' })
  @IsString()
  @Matches(/^\d+\.\d+\.\d+$/)
  version!: string;

  @ApiProperty({ example: 'City Trader Community Custom Strategy (Draft)' })
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ type: [String], example: ['XAUUSD'] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  symbols!: string[];

  @ApiProperty({ enum: Timeframe, isArray: true, example: [Timeframe.M5] })
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(Timeframe, { each: true })
  timeframes!: Timeframe[];

  @ApiPropertyOptional({ enum: StrategyExecutionMode, default: StrategyExecutionMode.CANDLE_CLOSE })
  @IsOptional()
  @IsEnum(StrategyExecutionMode)
  executionMode?: StrategyExecutionMode;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  simulationOnly?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  requiresOwnerRules?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isTestFixture?: boolean;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  configJson?: Record<string, unknown>;
}

export class CreateStrategyVersionDto {
  @ApiProperty({ example: '1.1.0' })
  @IsString()
  @Matches(/^\d+\.\d+\.\d+$/)
  version!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  symbols?: string[];

  @ApiPropertyOptional({ enum: Timeframe, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(Timeframe, { each: true })
  timeframes?: Timeframe[];

  @ApiPropertyOptional({ enum: StrategyExecutionMode })
  @IsOptional()
  @IsEnum(StrategyExecutionMode)
  executionMode?: StrategyExecutionMode;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  configJson?: Record<string, unknown>;
}
