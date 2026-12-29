import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Sokha Trader', maxLength: 120 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  public fullName?: string;

  @ApiPropertyOptional({ example: 'Asia/Phnom_Penh', maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  public timezone?: string;

  @ApiPropertyOptional({ example: 'km', maxLength: 16 })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  public preferredLocale?: string;
}
