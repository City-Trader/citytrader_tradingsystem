import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class GetQuotesQueryDto {
  @ApiPropertyOptional({
    example: 'XAUUSD',
    description: 'Single symbol or comma-separated symbols. Omit to return all enabled symbols.',
  })
  @IsOptional()
  @IsString()
  public symbol?: string;
}
