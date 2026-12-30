import { ErrorCode, Timeframe } from '@bui-help/shared-types';
import { Controller, Get, HttpStatus, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { MarketAccessGuard } from '../auth/guards/market-access.guard';
import { GetCandlesQueryDto } from '../candles/dto/get-candles-query.dto';
import { AppException } from '../common/exceptions/app.exception';
import { withMeta } from '../common/interceptors/response-envelope.interceptor';
import { GetQuotesQueryDto } from './dto/get-quotes-query.dto';
import { GoldHistoricalService } from './gold-historical.service';
import { MarketDataService } from './market-data.service';

@ApiTags('Market Data')
@UseGuards(MarketAccessGuard)
@Controller()
export class MarketDataController {
  constructor(
    private readonly marketDataService: MarketDataService,
    private readonly goldHistoricalService: GoldHistoricalService,
  ) {}

  @Get('candles')
  @ApiOperation({
    summary: 'Get historical OHLC candles sorted oldest-first (Lightweight Charts format)',
  })
  @ApiResponse({ status: 200, description: 'Historical candles with source metadata.' })
  @ApiResponse({ status: 400, description: 'Invalid symbol or timeframe.' })
  public async getCandles(@Query() query: GetCandlesQueryDto) {
    const tf = query.tf ?? query.timeframe;
    if (!tf || !Object.values(Timeframe).includes(tf)) {
      throw new AppException(
        ErrorCode.INVALID_TIMEFRAME,
        'Query parameter `tf` (or `timeframe`) is required and must be one of M1, M5, M15, M30, H1, H4, D1.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const { candles, meta } = await this.marketDataService.getCandlesWithMeta({
      symbol: query.symbol,
      timeframe: tf,
      limit: query.limit,
      fromSec: query.from,
      toSec: query.to,
    });

    return withMeta(candles, meta as unknown as Record<string, unknown>);
  }

  @Get('quotes')
  @ApiOperation({ summary: 'Get latest normalized Bid/Ask quote snapshot(s)' })
  public async getQuotes(@Query() query: GetQuotesQueryDto) {
    if (!query.symbol) {
      const all = await this.marketDataService.getQuotes();
      return withMeta(all, { count: all.length });
    }
    const requested = query.symbol
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const quotes = await this.marketDataService.getQuotes(requested);
    if (requested.length === 1) {
      return quotes[0] ?? null;
    }
    return withMeta(quotes, { count: quotes.length });
  }

  @Get('market/status')
  @ApiOperation({
    summary: 'Get live market feed status, capabilities, latency metrics, and mock indicator',
  })
  public getMarketStatus() {
    return this.marketDataService.getStatus();
  }

  @Get('market/gold/historical')
  @ApiOperation({
    summary: 'Get historical monthly XAUUSD benchmark prices (1833-present, open dataset)',
  })
  @ApiResponse({ status: 200, description: 'Monthly average gold prices with CC BY 4.0 attribution.' })
  public getGoldHistorical(@Query('from') from?: string, @Query('to') to?: string) {
    return this.goldHistoricalService.getHistorical({ from, to });
  }
}
