import { TradeActionType } from '@bui-help/shared-types';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class SelectedTicketModificationDto {
  @ApiProperty({ example: '9000010001' })
  @IsString()
  @Matches(/^\d+$/, { message: 'positionTicket must be a numeric string (BigInt-safe).' })
  public positionTicket!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  public stopLoss?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  public takeProfit?: number | null;

  @ApiPropertyOptional({ description: 'Optional partial close volume for CLOSE_SELECTED.' })
  @IsOptional()
  @IsNumber()
  public volume?: number;
}

export class BulkActionPreviewDto {
  @ApiProperty({ enum: TradeActionType })
  @IsEnum(TradeActionType)
  public actionType!: TradeActionType;

  @ApiProperty({
    example: 'idem-preview-001',
    description: 'Caller-supplied idempotency key to protect against duplicate execution.',
  })
  @IsString()
  @MinLength(4)
  @MaxLength(128)
  public idempotencyKey!: string;

  @ApiPropertyOptional({ example: 'XAUUSD' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  public symbol?: string;

  @ApiPropertyOptional({ nullable: true, description: 'Proposed SL for SET_ALL_BUY_TPSL / SET_ALL_SELL_TPSL.' })
  @IsOptional()
  @IsNumber()
  public stopLoss?: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Proposed TP for SET_ALL_BUY_TPSL / SET_ALL_SELL_TPSL.' })
  @IsOptional()
  @IsNumber()
  public takeProfit?: number | null;

  @ApiPropertyOptional({
    type: [String],
    description: 'Explicit ticket IDs for MODIFY_SELECTED / CLOSE_SELECTED / AUTO_BREAKEVEN_TP1.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @Matches(/^\d+$/, { each: true })
  public positionTickets?: string[];

  @ApiPropertyOptional({ type: [SelectedTicketModificationDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SelectedTicketModificationDto)
  public modifications?: SelectedTicketModificationDto[];

  @ApiPropertyOptional({
    default: 0,
    description: 'Offset in symbol points beyond openPrice when previewing AUTO_BREAKEVEN_TP1.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  public breakevenOffsetPoints?: number;
}

export class BulkActionConfirmDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  public previewId!: string;

  @ApiProperty({
    example: 'idem-confirm-001',
    description: 'Must match the preview idempotency key or uniquely identify this confirmation.',
  })
  @IsString()
  @MinLength(4)
  @MaxLength(128)
  public idempotencyKey!: string;

  @ApiProperty({
    example: true,
    description: 'Must be explicitly true to confirm execution of a previewed simulated demo action.',
  })
  @IsBoolean()
  public confirm!: boolean;
}

export class ListTradeActionsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  public page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  public limit = 20;
}

export class EvaluateBreakevenPolicyDto {
  @ApiProperty({ enum: ['PROFIT_POINTS', 'TP1_PRICE'], default: 'PROFIT_POINTS' })
  @IsEnum(['PROFIT_POINTS', 'TP1_PRICE'])
  public triggerMode!: 'PROFIT_POINTS' | 'TP1_PRICE';

  @ApiPropertyOptional({ example: 200, description: 'Minimum floating profit points before moving SL to breakeven.' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  public triggerPoints?: number;

  @ApiPropertyOptional({ example: 3632.0, description: 'Explicit TP1 price trigger when triggerMode=TP1_PRICE.' })
  @IsOptional()
  @IsNumber()
  public tp1Price?: number;

  @ApiPropertyOptional({ default: 10, description: 'Additional points beyond openPrice to lock in.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  public offsetPoints = 0;

  @ApiPropertyOptional({ default: true, description: 'Never loosen an already-protected Stop Loss.' })
  @IsOptional()
  @IsBoolean()
  public onlyImproveStopLoss = true;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @Matches(/^\d+$/, { each: true })
  public positionTickets?: string[];
}

export class EmergencyToggleDto {
  @ApiProperty({ example: 'Suspected broker quote anomaly — halting all execution.' })
  @IsString()
  @MinLength(5)
  @MaxLength(255)
  public reason!: string;
}
