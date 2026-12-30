import { Timeframe } from '@bui-help/shared-types';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class KeyLevelsQueryDto {
  @ApiPropertyOptional({ example: 'XAUUSD', description: 'Optional canonical symbol filter.' })
  @IsOptional()
  @IsString()
  symbol?: string;

  @ApiPropertyOptional({
    enum: Timeframe,
    default: Timeframe.M5,
    description: 'Source timeframe used to resolve session bars.',
  })
  @IsOptional()
  @IsEnum(Timeframe)
  timeframe?: Timeframe;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 1440,
    description: 'Override minimum closed bars required for previous session completeness.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  minPreviousBars?: number;
}
