import { Timeframe } from '@bui-help/shared-types';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class GetCandlesQueryDto {
  @ApiProperty({ example: 'XAUUSD', description: 'Canonical symbol name' })
  @IsString()
  public symbol!: string;

  @ApiPropertyOptional({
    enum: Timeframe,
    example: Timeframe.M5,
    description: 'Candle timeframe (alias for `timeframe`)',
  })
  @IsOptional()
  @IsEnum(Timeframe)
  public tf?: Timeframe;

  @ApiPropertyOptional({
    enum: Timeframe,
    example: Timeframe.M5,
    description: 'Candle timeframe',
  })
  @IsOptional()
  @IsEnum(Timeframe)
  public timeframe?: Timeframe;

  @ApiPropertyOptional({ example: 500, default: 500, minimum: 1, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  public limit?: number;

  @ApiPropertyOptional({
    example: 1760000100,
    description: 'Inclusive start openTime in Unix seconds (UTC)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  public from?: number;

  @ApiPropertyOptional({
    example: 1760086500,
    description: 'Exclusive end openTime in Unix seconds (UTC)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  public to?: number;
}
