import { EconomicImpact } from '@bui-help/shared-types';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export const ALLOWED_ALERT_OFFSETS_MINUTES = [0, 5, 15, 30, 60, 120, 1440] as const;
export const ALLOWED_ALERT_CHANNELS = ['IN_APP', 'TELEGRAM'] as const;

export class CreateNewsAlertRuleDto {
  @ApiProperty({ example: 'High-Impact USD Releases' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  public name!: string;

  @ApiPropertyOptional({ type: [String], example: ['USD', 'EUR'] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(10)
  @Matches(/^[A-Za-z]{3}$/, { each: true, message: 'Each currency must be a 3-letter ISO code.' })
  public currencies?: string[];

  @ApiPropertyOptional({ type: [String], example: ['INFLATION', 'CENTRAL_BANK'] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  public categories?: string[];

  @ApiPropertyOptional({ enum: EconomicImpact, default: EconomicImpact.HIGH })
  @IsOptional()
  @IsEnum(EconomicImpact)
  public minimumImpact?: EconomicImpact;

  @ApiPropertyOptional({
    type: [Number],
    example: [60, 15, 0],
    description: 'Allowed lead times in minutes: 0, 5, 15, 30, 60, 120, 1440',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @IsIn(ALLOWED_ALERT_OFFSETS_MINUTES, { each: true })
  public reminderOffsetsMinutes?: number[];

  @ApiPropertyOptional({
    type: [String],
    example: ['IN_APP'],
    description: 'Allowed delivery channels: IN_APP, TELEGRAM',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @ArrayMaxSize(2)
  @IsIn(ALLOWED_ALERT_CHANNELS, { each: true })
  public channels?: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  public isEnabled?: boolean;
}

export class UpdateNewsAlertRuleDto {
  @ApiPropertyOptional({ example: 'Updated USD Rule' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  public name?: string;

  @ApiPropertyOptional({ type: [String], example: ['USD'] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(10)
  @Matches(/^[A-Za-z]{3}$/, { each: true })
  public currencies?: string[];

  @ApiPropertyOptional({ type: [String], example: ['EMPLOYMENT'] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  public categories?: string[];

  @ApiPropertyOptional({ enum: EconomicImpact })
  @IsOptional()
  @IsEnum(EconomicImpact)
  public minimumImpact?: EconomicImpact;

  @ApiPropertyOptional({ type: [Number], example: [30, 5] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @IsIn(ALLOWED_ALERT_OFFSETS_MINUTES, { each: true })
  public reminderOffsetsMinutes?: number[];

  @ApiPropertyOptional({ type: [String], example: ['IN_APP'] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @ArrayMaxSize(2)
  @IsIn(ALLOWED_ALERT_CHANNELS, { each: true })
  public channels?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  public isEnabled?: boolean;
}
