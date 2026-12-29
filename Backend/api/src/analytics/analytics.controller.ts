import {
  JournalEntrySource,
  JournalTradeDirection,
} from '@bui-help/shared-types';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { AnalyticsService } from './analytics.service';

export class AnalyticsQueryDto {
  @IsOptional()
  @IsUUID()
  accountId?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  symbol?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  strategyId?: string;

  @IsOptional()
  @IsEnum(JournalTradeDirection)
  direction?: JournalTradeDirection;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  currency?: string;

  @IsOptional()
  @IsEnum(JournalEntrySource)
  source?: JournalEntrySource;

  @IsOptional()
  @IsString()
  startingBalance?: string;
}

@ApiTags('Trading Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly service: AnalyticsService) {}

  @Get('overview')
  @Permissions('analytics:read-own')
  @ApiOperation({ summary: 'Closed-trade performance overview (pure Decimal, empty-state safe)' })
  public async overview(@CurrentUser() user: AuthenticatedPrincipal, @Query() q: AnalyticsQueryDto) {
    const res = await this.service.computeForUser({ userId: user.userId, ...q });
    return res.overview;
  }

  @Get('pnl-curve')
  @Permissions('analytics:read-own')
  @ApiOperation({ summary: 'Cumulative closed-trade realized P&L curve' })
  public async pnlCurve(@CurrentUser() user: AuthenticatedPrincipal, @Query() q: AnalyticsQueryDto) {
    const res = await this.service.computeForUser({ userId: user.userId, ...q });
    return {
      currency: res.overview.currency,
      asOf: res.overview.asOf,
      calculationVersion: res.overview.calculationVersion,
      isSimulated: res.overview.isSimulated,
      points: res.pnlCurve,
    };
  }

  @Get('drawdown')
  @Permissions('analytics:read-own')
  @ApiOperation({ summary: 'Realized P&L drawdown (true equity drawdown remains null)' })
  public async drawdown(@CurrentUser() user: AuthenticatedPrincipal, @Query() q: AnalyticsQueryDto) {
    const res = await this.service.computeForUser({ userId: user.userId, ...q });
    return res.drawdown;
  }

  @Get('daily')
  @Permissions('analytics:read-own')
  @ApiOperation({ summary: 'Daily closed-trade performance breakdown (UTC)' })
  public async daily(@CurrentUser() user: AuthenticatedPrincipal, @Query() q: AnalyticsQueryDto) {
    const res = await this.service.computeForUser({ userId: user.userId, ...q });
    return { currency: res.overview.currency, items: res.daily };
  }

  @Get('weekly')
  @Permissions('analytics:read-own')
  @ApiOperation({ summary: 'ISO weekly closed-trade performance breakdown (UTC)' })
  public async weekly(@CurrentUser() user: AuthenticatedPrincipal, @Query() q: AnalyticsQueryDto) {
    const res = await this.service.computeForUser({ userId: user.userId, ...q });
    return { currency: res.overview.currency, items: res.weekly };
  }

  @Get('monthly')
  @Permissions('analytics:read-own')
  @ApiOperation({ summary: 'Monthly closed-trade performance breakdown (UTC)' })
  public async monthly(@CurrentUser() user: AuthenticatedPrincipal, @Query() q: AnalyticsQueryDto) {
    const res = await this.service.computeForUser({ userId: user.userId, ...q });
    return { currency: res.overview.currency, items: res.monthly };
  }

  @Get('symbols')
  @Permissions('analytics:read-own')
  @ApiOperation({ summary: 'Per-symbol performance breakdown' })
  public async symbols(@CurrentUser() user: AuthenticatedPrincipal, @Query() q: AnalyticsQueryDto) {
    const res = await this.service.computeForUser({ userId: user.userId, ...q });
    return { currency: res.overview.currency, items: res.symbols };
  }

  @Get('strategies')
  @Permissions('analytics:read-own')
  @ApiOperation({ summary: 'Per-strategy performance breakdown' })
  public async strategies(@CurrentUser() user: AuthenticatedPrincipal, @Query() q: AnalyticsQueryDto) {
    const res = await this.service.computeForUser({ userId: user.userId, ...q });
    return { currency: res.overview.currency, items: res.strategies };
  }

  @Get('sessions')
  @Permissions('analytics:read-own')
  @ApiOperation({ summary: 'Per-session performance breakdown (ASIA / LONDON / NEW_YORK / ROLLOVER)' })
  public async sessions(@CurrentUser() user: AuthenticatedPrincipal, @Query() q: AnalyticsQueryDto) {
    const res = await this.service.computeForUser({ userId: user.userId, ...q });
    return { currency: res.overview.currency, items: res.sessions };
  }
}
