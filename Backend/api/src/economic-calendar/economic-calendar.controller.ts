import { EconomicEventStatus, EconomicImpact } from '@bui-help/shared-types';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
} from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { RequestWithId } from '../common/middleware/request-id.middleware';
import { CalendarSyncService, EconomicCalendarService } from './economic-calendar.service';

export class ListEconomicEventsQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  currency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  country?: string;

  @IsOptional()
  @IsEnum(EconomicImpact)
  impact?: EconomicImpact;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;

  @IsOptional()
  @IsEnum(EconomicEventStatus)
  status?: EconomicEventStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 25;
}

export class ManualCalendarEventDto {
  @IsString()
  @MaxLength(128)
  externalEventId!: string;

  @IsString()
  @MaxLength(255)
  name!: string;

  @IsString()
  @MaxLength(64)
  country!: string;

  @IsString()
  @MaxLength(16)
  currency!: string;

  @IsString()
  @MaxLength(64)
  category!: string;

  @IsEnum(EconomicImpact)
  impact!: EconomicImpact;

  @IsEnum(EconomicEventStatus)
  status!: EconomicEventStatus;

  @IsDateString()
  scheduledAt!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  actual?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  forecast?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  previous?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  revisedPrevious?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  unit?: string | null;

  @IsOptional()
  @IsBoolean()
  isSimulated?: boolean;
}

@ApiTags('Economic Calendar')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('economic-calendar')
export class EconomicCalendarController {
  constructor(
    private readonly service: EconomicCalendarService,
    private readonly syncService: CalendarSyncService,
  ) {}

  @Get('events')
  @Permissions('calendar:read')
  @ApiOperation({ summary: 'List economic calendar events with bounded filters and pagination' })
  public async listEvents(@Query() query: ListEconomicEventsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const { items, total } = await this.service.listEvents({
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      currency: query.currency,
      country: query.country,
      impact: query.impact,
      category: query.category,
      status: query.status,
      page,
      limit,
    });
    return withMeta(items, { page, limit, total });
  }

  @Get('upcoming')
  @Permissions('calendar:read')
  @ApiOperation({ summary: 'List upcoming economic events (static route before :id)' })
  public async upcoming(
    @Query('currency') currency?: string,
    @Query('impact') impact?: EconomicImpact,
    @Query('limit') limitRaw?: string,
  ) {
    const limit = Math.min(Math.max(Number(limitRaw ?? 20) || 20, 1), 100);
    const items = await this.service.getUpcoming(limit, currency, impact);
    return withMeta(items, { limit, count: items.length });
  }

  @Get('status')
  @Permissions('calendar:read')
  @ApiOperation({ summary: 'Get economic calendar provider status and freshness' })
  public async status() {
    return this.service.getStatus();
  }

  @Post('events/manual')
  @HttpCode(200)
  @Permissions('calendar:admin')
  @ApiOperation({ summary: 'Admin manual upsert for authorized economic calendar announcement' })
  public async manualUpsert(
    @Body() dto: ManualCalendarEventDto,
    @CurrentUser() actor: AuthenticatedPrincipal,
    @Req() req: RequestWithId,
  ) {
    return this.service.adminManualUpsert(actor, dto, req.requestId ?? 'unknown');
  }

  @Post('sync')
  @HttpCode(200)
  @Permissions('calendar:admin')
  @ApiOperation({ summary: 'Trigger bounded economic calendar provider synchronization' })
  public async triggerSync(@Req() req: RequestWithId) {
    const fromUtc = new Date(Date.now() - 24 * 3600_000);
    const toUtc = new Date(Date.now() + 7 * 24 * 3600_000);
    return this.syncService.syncRange(fromUtc, toUtc, req.requestId ?? 'manual-sync');
  }

  @Get('events/:id')
  @Permissions('calendar:read')
  @ApiOperation({ summary: 'Get single economic event by ID' })
  public async getById(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.getById(id);
  }
}
