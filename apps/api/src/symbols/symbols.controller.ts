import { SymbolCategory } from '@bui-help/shared-types';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { MarketAccessGuard } from '../auth/guards/market-access.guard';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { SymbolsService } from './symbols.service';

@ApiTags('Market Data')
@UseGuards(MarketAccessGuard)
@Controller('symbols')
export class SymbolsController {
  constructor(private readonly symbolsService: SymbolsService) {}

  @Get()
  @ApiOperation({ summary: 'List supported symbols and broker-aware specifications' })
  @ApiQuery({ name: 'enabled', required: false, type: Boolean })
  @ApiQuery({ name: 'category', required: false, enum: SymbolCategory })
  public async listSymbols(
    @Query('enabled') enabled?: string,
    @Query('category') category?: SymbolCategory,
  ) {
    const parsedEnabled =
      enabled === undefined ? undefined : enabled.toLowerCase() === 'true';
    const symbols = await this.symbolsService.listSymbols({
      enabled: parsedEnabled,
      category,
    });
    return withMeta(symbols, {
      count: symbols.length,
      ...this.symbolsService.getProviderMeta(),
    });
  }

  @Get(':symbol')
  @ApiOperation({ summary: 'Get specification for a single canonical symbol' })
  public async getSymbol(@Param('symbol') symbol: string) {
    return this.symbolsService.getSymbolOrThrow(symbol);
  }
}
