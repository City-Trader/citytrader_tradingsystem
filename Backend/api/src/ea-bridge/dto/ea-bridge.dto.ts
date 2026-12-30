import {
  AccountType,
  EaPendingOrderType,
  EaSymbolSpecDto,
  PositionSide,
} from '@bui-help/shared-types';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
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

const DECIMAL_STR_PATTERN = /^-?\d+(\.\d{1,8})?$/;
const POS_DECIMAL_STR_PATTERN = /^\d+(\.\d{1,8})?$/;
const TICKET_STR_PATTERN = /^\d{1,20}$/;

export class CreateEaEnrollmentDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  public label?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{3,64}$/)
  public expectedLogin?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  public expectedServer?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{3,32}$/)
  public expectedBrokerSymbol?: string;
}

export class EaSymbolSpecInputDto implements EaSymbolSpecDto {
  @IsString()
  @Matches(/^XAUUSD$/)
  public canonicalSymbol!: 'XAUUSD';

  @IsString()
  @Matches(/^[A-Za-z0-9._-]{3,32}$/)
  public brokerSymbol!: string;

  @IsInt()
  @Min(0)
  @Max(8)
  public digits!: number;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public point!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public tickSize!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public tickValue!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public minVolume!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public maxVolume!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public volumeStep!: string;

  @IsInt()
  @Min(0)
  public stopsLevel!: number;

  @IsInt()
  @Min(0)
  public freezeLevel!: number;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public contractSize!: string;

  @IsString()
  @MaxLength(48)
  public tradeMode!: string;

  @IsString()
  @MaxLength(48)
  public executionMode!: string;

  @IsString()
  @MaxLength(48)
  public fillingMode!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  public supportedOrderModes?: string[];

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public bid!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public ask!: string;

  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public spreadPoints!: string;

  @IsBoolean()
  public marketOpen!: boolean;

  @IsString()
  public capturedAtUtc!: string;
}

export class CompleteEaEnrollmentDto {
  @IsString()
  @MinLength(16)
  @MaxLength(200)
  public enrollmentToken!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9._-]{3,64}$/)
  public accountLogin!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  public brokerServer!: string;

  @IsString()
  @MaxLength(32)
  public mt5TradeMode!: string;

  @IsOptional()
  @IsEnum(AccountType)
  public accountType?: AccountType;

  @IsString()
  @Matches(/^(USD|USC)$/)
  public currency!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  public leverage?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  public terminalCompany?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  public terminalBuild?: string;

  @ValidateNested()
  @Type(() => EaSymbolSpecInputDto)
  public symbolSpec!: EaSymbolSpecInputDto;
}

export class EaHeartbeatDto {
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{3,64}$/)
  public accountLogin!: string;

  @IsString()
  @MaxLength(120)
  public brokerServer!: string;

  @IsString()
  @MaxLength(32)
  public mt5TradeMode!: string;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public bid?: string;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public ask?: string;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public spreadPoints?: string;

  @IsOptional()
  @IsBoolean()
  public marketOpen?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  public lastError?: string;
}

export class EaPositionSyncItemDto {
  @IsString()
  @Matches(TICKET_STR_PATTERN)
  public positionTicket!: string;

  @IsString()
  @MaxLength(64)
  public symbol!: string;

  @IsEnum(PositionSide)
  public side!: PositionSide;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public volume!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public openPrice!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public currentPrice!: string;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public stopLoss?: string | null;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public takeProfit?: string | null;

  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public swap!: string;

  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public commission!: string;

  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public profit!: string;

  @IsOptional()
  @IsString()
  public magicNumber?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  public comment?: string | null;

  @IsString()
  public openedAtUtc!: string;
}

export class EaPendingOrderSyncItemDto {
  @IsString()
  @Matches(TICKET_STR_PATTERN)
  public orderTicket!: string;

  @IsString()
  @MaxLength(64)
  public symbol!: string;

  @IsString()
  @Matches(/^(BUY_LIMIT|SELL_LIMIT|BUY_STOP|SELL_STOP|BUY_STOP_LIMIT|SELL_STOP_LIMIT)$/)
  public orderType!: EaPendingOrderType;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public volume!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public price!: string;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public stopLoss?: string | null;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public takeProfit?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  public comment?: string | null;

  @IsString()
  public placedAtUtc!: string;

  @IsOptional()
  @IsString()
  public expiresAtUtc?: string | null;
}

export class EaSyncSnapshotDto {
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{3,64}$/)
  public accountLogin!: string;

  @IsString()
  @MaxLength(120)
  public brokerServer!: string;

  @IsString()
  @MaxLength(32)
  public mt5TradeMode!: string;

  @IsString()
  @Matches(/^(USD|USC)$/)
  public currency!: string;

  @IsInt()
  @Min(1)
  @Max(10000)
  public leverage!: number;

  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public balance!: string;

  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public equity!: string;

  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public margin!: string;

  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public freeMargin!: string;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_PATTERN)
  public marginLevel?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => EaSymbolSpecInputDto)
  public symbolSpec?: EaSymbolSpecInputDto;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EaPositionSyncItemDto)
  public positions!: EaPositionSyncItemDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EaPendingOrderSyncItemDto)
  public pendingOrders!: EaPendingOrderSyncItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(255)
  public historyCursor?: string;
}

export class EaCommandAckDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  public message?: string;
}

export class EaCommandResultDto {
  @IsString()
  @Matches(/^(ACCEPTED|PARTIALLY_FILLED|FILLED|REJECTED|CANCELLED|UNKNOWN|FAILED)$/)
  public status!:
    | 'ACCEPTED'
    | 'PARTIALLY_FILLED'
    | 'FILLED'
    | 'REJECTED'
    | 'CANCELLED'
    | 'UNKNOWN'
    | 'FAILED';

  @IsOptional()
  @IsInt()
  public brokerRetcode?: number;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  public brokerMessage?: string;

  @IsOptional()
  @IsString()
  @Matches(TICKET_STR_PATTERN)
  public orderTicket?: string | null;

  @IsOptional()
  @IsString()
  @Matches(TICKET_STR_PATTERN)
  public dealTicket?: string | null;

  @IsOptional()
  @IsString()
  @Matches(TICKET_STR_PATTERN)
  public positionTicket?: string | null;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public remainingVolume?: string | null;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public executionPrice?: string | null;

  @IsOptional()
  @IsObject()
  public brokerState?: Record<string, unknown>;
}

export class EaMarketOrderRequestDto {
  @IsOptional()
  @IsString()
  @Matches(/^XAUUSD$/i)
  public symbol?: string;

  @IsEnum(PositionSide)
  public side!: PositionSide;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public volume!: string;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public stopLoss?: string | null;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public takeProfit?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(200)
  public deviationPoints?: number;

  @IsUUID()
  public idempotencyKey!: string;

  @IsBoolean()
  public confirm!: boolean;
}

export class EaPendingOrderRequestDto {
  @IsOptional()
  @IsString()
  @Matches(/^XAUUSD$/i)
  public symbol?: string;

  @IsString()
  @Matches(/^(BUY_LIMIT|SELL_LIMIT|BUY_STOP|SELL_STOP|BUY_STOP_LIMIT|SELL_STOP_LIMIT)$/)
  public orderType!: EaPendingOrderType;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public volume!: string;

  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public price!: string;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public stopLoss?: string | null;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public takeProfit?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(200)
  public deviationPoints?: number;

  @IsUUID()
  public idempotencyKey!: string;

  @IsBoolean()
  public confirm!: boolean;
}

export class EaModifyPendingOrderDto {
  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public price?: string | null;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public stopLoss?: string | null;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public takeProfit?: string | null;

  @IsUUID()
  public idempotencyKey!: string;

  @IsBoolean()
  public confirm!: boolean;
}

export class EaModifyPositionDto {
  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public stopLoss?: string | null;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public takeProfit?: string | null;

  @IsUUID()
  public idempotencyKey!: string;

  @IsBoolean()
  public confirm!: boolean;
}

export class EaClosePositionDto {
  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public volume?: string | null;

  @IsUUID()
  public idempotencyKey!: string;

  @IsBoolean()
  public confirm!: boolean;
}

export class EaCancelPendingDto {
  @IsUUID()
  public idempotencyKey!: string;

  @IsBoolean()
  public confirm!: boolean;
}

export class UpdateTradingRiskLimitDto {
  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public defaultVolume?: string;

  @IsOptional()
  @IsString()
  @Matches(POS_DECIMAL_STR_PATTERN)
  public maxVolume?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  public maxOpenPositions?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  public maxPendingOrders?: number;

  @IsOptional()
  @IsBoolean()
  public requireStopLoss?: boolean;

  @IsOptional()
  @IsBoolean()
  public requireTakeProfit?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(200)
  public maxDeviationPoints?: number;

  @IsOptional()
  @IsBoolean()
  public perAccountEmergencyStop?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  public perAccountStopReason?: string | null;
}

export class AuthorizeDemoExecutionDto {
  @IsBoolean()
  public authorized!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  public reason?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(1)
  public maxVolumeOverride?: number;
}
