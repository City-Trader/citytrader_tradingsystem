import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class SubmitIbVerificationDto {
  @ApiProperty({
    example: '569324144',
    description: 'MT5 account login ID (string, no broker-specific fixed length assumption)',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{3,32}$/, {
    message: 'mt5AccountId must be 3-32 alphanumeric characters (letters, digits, ., _, -).',
  })
  public mt5AccountId!: string;

  @ApiProperty({ example: 'Example-MT5-Server' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  public brokerServer!: string;

  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  @MaxLength(255)
  public email!: string;
}

export class ApproveIbVerificationDto {
  @ApiProperty({
    example: 'IB-PORTAL-REF-2026-001',
    description: 'Reference to verified broker/IB report or documentary evidence',
  })
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  public evidenceReference!: string;

  @ApiPropertyOptional({ example: 'Verified under City Trader Community IB group report.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  public notes?: string;
}

export class RejectOrRevokeIbDto {
  @ApiProperty({ example: 'Account ID was not found under authorized IB partner records.' })
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  public reason!: string;

  @ApiPropertyOptional({ example: 'IB-PORTAL-CHECK-2026-002' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  public evidenceReference?: string;
}
