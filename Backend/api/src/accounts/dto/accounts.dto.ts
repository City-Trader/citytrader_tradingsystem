import { AccountType, MarketDataProviderType } from '@bui-help/shared-types';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class ConnectAccountDto {
  @ApiProperty({ example: '500123456', description: 'MT5 account login ID (stored safely as string).' })
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9._-]+$/, { message: 'accountLogin contains invalid characters.' })
  public accountLogin!: string;

  @ApiPropertyOptional({ example: 'MOCK-DEMO-01', default: 'MOCK-DEMO-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  public brokerServerCode?: string;

  @ApiPropertyOptional({ enum: MarketDataProviderType, default: MarketDataProviderType.MOCK })
  @IsOptional()
  @IsEnum(MarketDataProviderType)
  public provider?: MarketDataProviderType;

  @ApiPropertyOptional({ example: 'City Trader Demo Gold' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  public accountLabel?: string;

  @ApiPropertyOptional({ enum: AccountType, default: AccountType.DEMO })
  @IsOptional()
  @IsEnum(AccountType)
  public accountType?: AccountType;

  @ApiPropertyOptional({ example: 'USD', description: 'Account currency (USD or USC for cent accounts).' })
  @IsOptional()
  @IsString()
  @Matches(/^(USD|USC)$/, { message: 'Supported Phase 5 demo currencies are USD and USC.' })
  public currency?: string;

  @ApiPropertyOptional({
    description:
      'Optional credential/investor secret for future authorized providers. Encrypted with AES-256-GCM; NEVER logged or returned. Not required for MOCK accounts.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  public credentialSecret?: string;

  @ApiPropertyOptional({
    description: 'Optional external vault/MetaApi secret reference ID.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  public externalSecretRef?: string;

  @ApiPropertyOptional({
    default: true,
    description:
      'Explicit opt-in for simulated MOCK demo bulk actions only. Always forced false for real/live accounts.',
  })
  @IsOptional()
  @IsBoolean()
  public enableDemoSimulation?: boolean;
}
