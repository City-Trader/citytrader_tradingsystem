import { MarketDataProviderType, PriceBasis } from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService) {}

  get nodeEnv(): string {
    return this.config.get<string>('NODE_ENV', 'development');
  }

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }

  get appName(): string {
    return this.config.get<string>('APP_NAME', 'bui-help-trading-api');
  }

  get port(): number {
    return this.config.get<number>('APP_PORT', 4000);
  }

  get logLevel(): string {
    return this.config.get<string>('LOG_LEVEL', 'info');
  }

  get logPretty(): boolean {
    return this.config.get<boolean>('LOG_PRETTY', false);
  }

  get swaggerEnabled(): boolean {
    return this.config.get<boolean>('SWAGGER_ENABLED', !this.isProduction);
  }

  get corsOrigins(): string[] {
    return this.config
      .get<string>('CORS_ORIGINS', 'http://localhost:3000')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  get corsPreviewOriginRegex(): string {
    return this.config.get<string>('CORS_PREVIEW_ORIGIN_REGEX', '').trim();
  }

  get jwtAccessSecret(): string {
    return this.config.get<string>(
      'JWT_ACCESS_SECRET',
      'dev-only-jwt-secret-change-in-production-32chars',
    );
  }

  get marketStoreDriver(): 'prisma' | 'memory' {
    return this.config.get<'prisma' | 'memory'>('MARKET_STORE_DRIVER', 'prisma');
  }

  get cacheDriver(): 'redis' | 'memory' {
    return this.config.get<'redis' | 'memory'>('CACHE_DRIVER', 'redis');
  }

  get redisUrl(): string {
    const explicit = this.config.get<string>('REDIS_URL', '');
    if (explicit) {
      return explicit;
    }
    const host = this.config.get<string>('REDIS_HOST', 'localhost');
    const port = this.config.get<number>('REDIS_PORT', 6379);
    const password = this.config.get<string>('REDIS_PASSWORD', '');
    return password ? `redis://:${encodeURIComponent(password)}@${host}:${port}` : `redis://${host}:${port}`;
  }

  get redisKeyPrefix(): string {
    return this.config.get<string>('REDIS_KEY_PREFIX', 'buihelp:');
  }

  get marketDataProvider(): MarketDataProviderType {
    return this.config.get<MarketDataProviderType>(
      'MARKET_DATA_PROVIDER',
      MarketDataProviderType.MOCK,
    );
  }

  get marketBrokerServer(): string {
    return this.config.get<string>('MARKET_BROKER_SERVER', 'MOCK-DEMO-01');
  }

  get marketPriceBasis(): PriceBasis {
    return this.config.get<PriceBasis>('MARKET_PRICE_BASIS', PriceBasis.BID);
  }

  get enabledSymbols(): string[] {
    return this.config
      .get<string>('MARKET_ENABLED_SYMBOLS', 'XAUUSD')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
  }

  get candleDefaultLimit(): number {
    return this.config.get<number>('MARKET_CANDLE_DEFAULT_LIMIT', 500);
  }

  get candleMaxLimit(): number {
    return this.config.get<number>('MARKET_CANDLE_MAX_LIMIT', 1000);
  }

  get candleCacheTtlSec(): number {
    return this.config.get<number>('MARKET_CANDLE_CACHE_TTL_SEC', 30);
  }

  get quoteDelayedMs(): number {
    return this.config.get<number>('MARKET_QUOTE_DELAYED_MS', 5000);
  }

  get quoteStaleMs(): number {
    return this.config.get<number>('MARKET_QUOTE_STALE_MS', 15000);
  }

  get outOfOrderWindowMs(): number {
    return this.config.get<number>('MARKET_OUT_OF_ORDER_WINDOW_MS', 5000);
  }

  get duplicateWindowSize(): number {
    return this.config.get<number>('MARKET_DUPLICATE_WINDOW_SIZE', 5000);
  }

  get replayBufferSize(): number {
    return this.config.get<number>('MARKET_REPLAY_BUFFER_SIZE', 500);
  }

  get mockTickIntervalMs(): number {
    return this.config.get<number>('MOCK_TICK_INTERVAL_MS', 500);
  }

  get mockSeed(): number {
    return this.config.get<number>('MOCK_SEED', 20261228);
  }

  get mockBasePriceXauusd(): number {
    return this.config.get<number>('MOCK_BASE_PRICE_XAUUSD', 3635.99);
  }

  get mockSpreadXauusd(): number {
    return this.config.get<number>('MOCK_SPREAD_XAUUSD', 0.3);
  }

  get mockHistoricalBars(): number {
    return this.config.get<number>('MOCK_HISTORICAL_BARS', 600);
  }

  get mockIgnoreMarketHours(): boolean {
    return this.config.get<boolean>('MOCK_IGNORE_MARKET_HOURS', true);
  }

  get wsPublicMockAllowed(): boolean {
    return (
      !this.isProduction &&
      this.marketDataProvider === MarketDataProviderType.MOCK &&
      this.config.get<boolean>('MARKET_WS_PUBLIC_MOCK', true)
    );
  }

  get wsMaxSubscriptionsPerClient(): number {
    return this.config.get<number>('WS_MAX_SUBSCRIPTIONS_PER_CLIENT', 10);
  }

  get wsSlowClientMaxBufferedBytes(): number {
    return this.config.get<number>('WS_SLOW_CLIENT_MAX_BUFFERED_BYTES', 262144);
  }

  get wsEnableRedisAdapter(): boolean {
    return this.cacheDriver === 'redis' && this.config.get<boolean>('WS_ENABLE_REDIS_ADAPTER', true);
  }

  get globalTradingEnabled(): boolean {
    return this.config.get<boolean>('GLOBAL_TRADING_ENABLED', false);
  }

  get liveTradingEnabled(): boolean {
    return this.config.get<boolean>('LIVE_TRADING_ENABLED', false);
  }

  get lirunexConfigured(): boolean {
    return Boolean(
      this.config.get<string>('LIRUNEX_API_BASE_URL') &&
        this.config.get<string>('LIRUNEX_API_KEY'),
    );
  }

  get metaApiConfigured(): boolean {
    return Boolean(
      this.config.get<string>('METAAPI_TOKEN') && this.config.get<string>('METAAPI_ACCOUNT_ID'),
    );
  }

  get mt5BridgeConfigured(): boolean {
    return Boolean(
      this.config.get<string>('MT5_BRIDGE_URL') &&
        this.config.get<string>('MT5_BRIDGE_HMAC_SECRET'),
    );
  }

  get throttleTtlMs(): number {
    return this.config.get<number>('THROTTLE_TTL_MS', 60000);
  }

  get throttleLimit(): number {
    return this.config.get<number>('THROTTLE_LIMIT', 120);
  }
}
