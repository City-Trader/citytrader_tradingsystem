import { Timeframe } from '@bui-help/shared-types';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../auth/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard } from '../auth/guards/auth.guards';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { KeyLevelsQueryDto } from './dto/key-levels-query.dto';
import { KeyLevelsService } from './key-levels.service';

@ApiTags('Key Levels')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('key-levels')
export class KeyLevelsController {
  constructor(private readonly keyLevels: KeyLevelsService) {}

  @Get()
  @Permissions('key-levels:read')
  @ApiOperation({ summary: 'List broker-session-aware PDH/PDL/MLP key levels for enabled symbols' })
  public async list(@Query() query: KeyLevelsQueryDto) {
    const items = await this.keyLevels.listKeyLevels({
      symbol: query.symbol,
      timeframe: query.timeframe,
      minPreviousBars: query.minPreviousBars,
    });
    return withMeta(items, { count: items.length });
  }

  @Get(':symbol')
  @Permissions('key-levels:read')
  @ApiOperation({ summary: 'Get PDH/PDL/MLP key levels for a single symbol' })
  public async getOne(
    @Param('symbol') symbol: string,
    @Query() query: KeyLevelsQueryDto,
  ) {
    return this.keyLevels.getKeyLevelsForSymbol(
      symbol,
      query.timeframe ?? Timeframe.M5,
      query.minPreviousBars,
    );
  }
}
