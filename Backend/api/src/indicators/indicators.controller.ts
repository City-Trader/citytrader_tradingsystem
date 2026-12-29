import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { IndicatorsQueryDto } from './dto/indicators-query.dto';
import { IndicatorsService } from './indicators.service';

@ApiTags('Indicators')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('indicators')
export class IndicatorsController {
  constructor(private readonly indicators: IndicatorsService) {}

  @Get()
  @Permissions('key-levels:read')
  @ApiOperation({ summary: 'Compute deterministic closed-bar indicators for enabled symbols' })
  public async list(@Query() query: IndicatorsQueryDto) {
    const items = await this.indicators.listIndicators(query);
    return withMeta(items, { count: items.length });
  }

  @Get(':symbol')
  @Permissions('key-levels:read')
  @ApiOperation({ summary: 'Compute deterministic closed-bar indicators for one symbol' })
  public async getOne(
    @Param('symbol') symbol: string,
    @Query() query: IndicatorsQueryDto,
  ) {
    return this.indicators.getIndicatorsForSymbol(symbol, query);
  }
}
