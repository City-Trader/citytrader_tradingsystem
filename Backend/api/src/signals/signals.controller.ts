import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../auth/decorators/auth.decorators';
import { EmailVerifiedGuard, JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { SignalsQueryDto } from './dto/signals-query.dto';
import { SignalsService } from './signals.service';

@ApiTags('Signals')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, EmailVerifiedGuard, PermissionsGuard)
@Controller('signals')
export class SignalsController {
  constructor(private readonly signals: SignalsService) {}

  @Get()
  @Permissions('signals:read')
  @ApiOperation({ summary: 'List paginated signals (requires verified email + VIP_MEMBER role or admin)' })
  public async list(@Query() query: SignalsQueryDto) {
    const res = await this.signals.listSignals(query);
    return withMeta(res.data, res.meta);
  }

  // Static routes MUST be declared before parameterized `:id`.
  @Get('active')
  @Permissions('signals:read')
  @ApiOperation({ summary: 'List active non-terminal signals (PENDING, ACTIVE, TP1_HIT)' })
  public async active(@Query() query: SignalsQueryDto) {
    const res = await this.signals.listActive(query);
    return withMeta(res.data, res.meta);
  }

  @Get('history')
  @Permissions('signals:history:read')
  @ApiOperation({ summary: 'List terminal signal history (TP2_HIT, SL_HIT, EXPIRED, CANCELLED)' })
  public async history(@Query() query: SignalsQueryDto) {
    const res = await this.signals.listHistory(query);
    return withMeta(res.data, res.meta);
  }

  @Get(':id')
  @Permissions('signals:read')
  @ApiOperation({ summary: 'Get single signal details' })
  public async getOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.signals.getByIdOrThrow(id);
  }

  @Get(':id/events')
  @Permissions('signals:history:read')
  @ApiOperation({ summary: 'Get immutable ordered lifecycle events for a signal' })
  public async getEvents(@Param('id', ParseUUIDPipe) id: string) {
    const items = await this.signals.getEventsOrThrow(id);
    return withMeta(items, { count: items.length });
  }
}
