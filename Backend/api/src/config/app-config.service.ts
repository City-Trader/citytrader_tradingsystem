import { MarketAccessPolicy, MarketDataProviderType, PriceBasis } from '@bui-help/shared-types';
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

  get isDeployed(): boolean {
    return this.nodeEnv === 'production' || this.nodeEnv === 'staging';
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

  get swaggerProtectToken(): string {
    return this.config.get<string>('SWAGGER_PROTECT_TOKEN', '').trim();
  }

  get trustProxy(): string {
    return this.config.get<string>('TRUST_PROXY', '').trim();
  }

  get httpJsonLimit(): string {
    return this.config.get<string>('HTTP_JSON_LIMIT', '1mb').trim();
  }

  get seedDevAccounts(): boolean {
    return this.config.get<boolean>('SEED_DEV_ACCOUNTS', false);
  }

  get goldHistorySyncEnabled(): boolean {
    return this.config.get<boolean>('GOLD_HISTORY_SYNC_ENABLED', true);
  }

  get metricsToken(): string {
    return this.config.get<string>('METRICS_TOKEN', '').trim();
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
      'dev-only-jwt-access-secret-change-in-production-32chars',
    );
  }

  get jwtRefreshSecret(): string {
    return this.config.get<string>(
      'JWT_REFRESH_SECRET',
      'dev-only-jwt-refresh-secret-change-in-production-32chars',
    );
  }

  get jwtIssuer(): string {
    return this.config.get<string>('JWT_ISSUER', 'bui-help-trading-api');
  }

  get jwtAudience(): string {
    return this.config.get<string>('JWT_AUDIENCE', 'bui-help-trading-web');
  }

  get jwtAccessTtl(): string {
    const explicit = this.config.get<string>('JWT_ACCESS_TTL', '').trim();
    if (explicit) {
      return explicit;
    }
    return this.config.get<string>('JWT_ACCESS_EXPIRES_IN', '15m');
  }

  get jwtRefreshTtl(): string {
    return this.config.get<string>('JWT_REFRESH_TTL', '7d');
  }

  get frontendUrl(): string {
    return this.config.get<string>('APP_FRONTEND_URL', 'http://localhost:3000').replace(/\/+$/, '');
  }

  get refreshCookieName(): string {
    return this.config.get<string>('REFRESH_COOKIE_NAME', 'buihelp_refresh_token');
  }

  get refreshCookieSameSite(): 'lax' | 'strict' | 'none' {
    return this.config.get<'lax' | 'strict' | 'none'>('REFRESH_COOKIE_SAME_SITE', 'lax');
  }

  get refreshCookieSecure(): boolean {
    const explicit = this.config.get<boolean | undefined>('REFRESH_COOKIE_SECURE');
    if (typeof explicit === 'boolean') {
      return explicit;
    }
    return this.nodeEnv === 'production' || this.nodeEnv === 'staging';
  }

  get refreshCookieDomain(): string | undefined {
    const val = this.config.get<string>('REFRESH_COOKIE_DOMAIN', '').trim();
    return val || undefined;
  }

  get emailProvider(): 'DEV' | 'SMTP' | 'TEST' {
    return this.config.get<'DEV' | 'SMTP' | 'TEST'>('EMAIL_PROVIDER', 'DEV');
  }

  get emailTokenTtlMin(): number {
    return this.config.get<number>('EMAIL_TOKEN_TTL_MIN', 30);
  }

  get emailResendCooldownSec(): number {
    return this.config.get<number>('EMAIL_RESEND_COOLDOWN_SEC', 60);
  }

  get emailMaxAttempts(): number {
    return this.config.get<number>('EMAIL_MAX_ATTEMPTS', 5);
  }

  get passwordResetTtlMin(): number {
    return this.config.get<number>('PASSWORD_RESET_TTL_MIN', 30);
  }

  get smtpHost(): string {
    return this.config.get<string>('SMTP_HOST', '');
  }

  get smtpPort(): number {
    return this.config.get<number>('SMTP_PORT', 587);
  }

  get smtpSecure(): boolean {
    return this.config.get<boolean>('SMTP_SECURE', false);
  }

  get smtpUser(): string {
    return this.config.get<string>('SMTP_USER', '');
  }

  get smtpPassword(): string {
    return this.config.get<string>('SMTP_PASSWORD', '');
  }

  get emailFrom(): string {
    return this.config.get<string>('EMAIL_FROM', 'noreply@buihelp.local');
  }

  get ibVerificationProvider(): 'MANUAL' | 'LIRUNEX_PARTNER_API' | 'MOCK' {
    return this.config.get<'MANUAL' | 'LIRUNEX_PARTNER_API' | 'MOCK'>(
      'IB_VERIFICATION_PROVIDER',
      'MANUAL',
    );
  }

  get ibSubmitRateLimitPerHour(): number {
    return this.config.get<number>('IB_SUBMIT_RATE_LIMIT_PER_HOUR', 5);
  }

  get marketAccessPolicy(): MarketAccessPolicy {
    const explicit = this.config.get<MarketAccessPolicy | undefined>('MARKET_ACCESS_POLICY');
    if (explicit) {
      return explicit;
    }
    return this.wsPublicMockAllowed
      ? MarketAccessPolicy.PUBLIC_MOCK
      : MarketAccessPolicy.AUTHENTICATED;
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
      !this.isDeployed &&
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

  get tradingAccountProvider(): MarketDataProviderType {
    return this.config.get<MarketDataProviderType>(
      'TRADING_ACCOUNT_PROVIDER',
      MarketDataProviderType.MOCK,
    );
  }

  get credentialEncryptionKey(): string {
    return this.config.get<string>('CREDENTIAL_ENCRYPTION_KEY', '').trim();
  }

  get credentialEncryptionKeyVersion(): number {
    return this.config.get<number>('CREDENTIAL_ENCRYPTION_KEY_VERSION', 1);
  }

  get tradingPreviewTtlSec(): number {
    return this.config.get<number>('TRADING_PREVIEW_TTL_SEC', 60);
  }

  get tradingMaxDataAgeMs(): number {
    return this.config.get<number>('TRADING_MAX_DATA_AGE_MS', 30000);
  }

  get demoSimulatedTradingEnabled(): boolean {
    return (
      !this.isProduction &&
      this.config.get<boolean>('DEMO_SIMULATED_TRADING_ENABLED', true)
    );
  }

  get signalsEnableTestFixtureStrategy(): boolean {
    return (
      !this.isProduction &&
      this.config.get<boolean>('SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY', false)
    );
  }

  get signalsOutboxPollMs(): number {
    return this.config.get<number>('SIGNALS_OUTBOX_POLL_MS', 1000);
  }

  get signalsReplayBufferSize(): number {
    return this.config.get<number>('SIGNALS_REPLAY_BUFFER_SIZE', 500);
  }

  get signalEvalOnCandleCloseOnly(): boolean {
    return this.config.get<boolean>('SIGNAL_EVAL_ON_CANDLE_CLOSE_ONLY', true);
  }

  get keyLevelsMinPrevSessionBars(): number {
    return this.config.get<number>('KEY_LEVELS_MIN_PREV_SESSION_BARS', 1);
  }

  get keyLevelsRecomputeIntervalMs(): number {
    return this.config.get<number>('KEY_LEVELS_RECOMPUTE_INTERVAL_MS', 2000);
  }

  get riskUsdToUscRate(): number {
    return this.config.get<number>('RISK_USD_TO_USC_RATE', 100);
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
    return Boolean(this.mt5BridgeUrl && this.mt5BridgeHmacSecret);
  }

  get mt5BridgeUrl(): string {
    return this.config.get<string>('MT5_BRIDGE_URL', '').trim();
  }

  get mt5BridgeHmacSecret(): string {
    return this.config.get<string>('MT5_BRIDGE_HMAC_SECRET', '').trim();
  }

  get mt5BridgeTimeoutMs(): number {
    return this.config.get<number>('MT5_BRIDGE_TIMEOUT_MS', 5000);
  }

  get mt5BridgeReconnectMaxMs(): number {
    return this.config.get<number>('MT5_BRIDGE_RECONNECT_MAX_MS', 30000);
  }

  // Phase 6.1: MetaRPC NodeMT5 (read-only shared demo market data provider; disabled by default)
  get metarpcEnabled(): boolean {
    return this.config.get<boolean>('METARPC_ENABLED', false);
  }

  get metarpcAllowTerminalCreation(): boolean {
    return this.config.get<boolean>('METARPC_ALLOW_TERMINAL_CREATION', false);
  }

  get metarpcDemoOnly(): boolean {
    return this.config.get<boolean>('METARPC_DEMO_ONLY', true);
  }

  get metarpcReadOnly(): boolean {
    return this.config.get<boolean>('METARPC_READ_ONLY', true);
  }

  get mrpcApiKey(): string {
    return this.config.get<string>('MRPC_API_KEY', '').trim();
  }

  get metarpcHost(): string {
    return this.config.get<string>('METARPC_HOST', 'mt5.mrpc.pro').trim();
  }

  get metarpcPort(): number {
    return this.config.get<number>('METARPC_PORT', 443);
  }

  get metarpcTerminalId(): string {
    return this.config.get<string>('METARPC_TERMINAL_ID', '').trim();
  }

  get metarpcTerminalExpirationMin(): number {
    return this.config.get<number>('METARPC_TERMINAL_EXPIRATION_MIN', 60);
  }

  get metarpcDeleteOnDisconnect(): boolean {
    return this.config.get<boolean>('METARPC_DELETE_ON_DISCONNECT', false);
  }

  get metarpcServer(): string {
    return this.config.get<string>('METARPC_SERVER', '').trim();
  }

  get metarpcLogin(): string {
    return this.config.get<string>('METARPC_LOGIN', '').trim();
  }

  get metarpcInvestorPassword(): string {
    return this.config.get<string>('METARPC_INVESTOR_PASSWORD', '').trim();
  }

  get metarpcSymbolMap(): Record<string, string> {
    const raw = this.config.get<string>('METARPC_SYMBOL_MAP_JSON', '{}').trim();
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, string>;
      const normalized: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        normalized[k.trim().toUpperCase()] = v.trim();
      }
      return normalized;
    } catch {
      return {};
    }
  }

  get metarpcCallTimeoutMs(): number {
    return this.config.get<number>('METARPC_CALL_TIMEOUT_MS', 10000);
  }

  get metarpcReconnectMaxMs(): number {
    return this.config.get<number>('METARPC_RECONNECT_MAX_MS', 30000);
  }

  get metarpcMaxReconnectAttempts(): number {
    return this.config.get<number>('METARPC_MAX_RECONNECT_ATTEMPTS', 10);
  }

  get metarpcLockTtlSec(): number {
    return this.config.get<number>('METARPC_LOCK_TTL_SEC', 30);
  }

  get metarpcLockRenewMs(): number {
    return this.config.get<number>('METARPC_LOCK_RENEW_MS', 10000);
  }

  get metarpcHistoryMaxLookbackDays(): number {
    return this.config.get<number>('METARPC_HISTORY_MAX_LOOKBACK_DAYS', 90);
  }

  get metarpcSymbolCacheTtlSec(): number {
    return this.config.get<number>('METARPC_SYMBOL_CACHE_TTL_SEC', 600);
  }

  get metarpcRestMaxRequestsPerMinute(): number {
    return this.config.get<number>('METARPC_REST_MAX_REQUESTS_PER_MINUTE', 240);
  }

  get metarpcRestReservedRpm(): number {
    return this.config.get<number>('METARPC_REST_RESERVED_RPM', 30);
  }

  get metarpcConfigured(): boolean {
    return Boolean(
      this.metarpcEnabled &&
        this.mrpcApiKey &&
        this.metarpcHost &&
        this.metarpcServer &&
        this.metarpcLogin &&
        this.metarpcInvestorPassword,
    );
  }

  get throttleTtlMs(): number {
    return this.config.get<number>('THROTTLE_TTL_MS', 60000);
  }

  get throttleLimit(): number {
    return this.config.get<number>('THROTTLE_LIMIT', 120);
  }

  // Cloudflare Edge Proxy & Turnstile Bot Protection
  get cloudflareProxyEnabled(): boolean {
    return this.config.get<boolean>('CLOUDFLARE_PROXY_ENABLED', false);
  }

  get turnstileEnabled(): boolean {
    return this.config.get<boolean>('TURNSTILE_ENABLED', false);
  }

  get turnstileSecretKey(): string {
    return this.config.get<string>('CLOUDFLARE_TURNSTILE_SECRET_KEY', '').trim();
  }

  get turnstileVerifyUrl(): string {
    return this.config
      .get<string>('TURNSTILE_VERIFY_URL', 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
      .trim();
  }

  get turnstileTimeoutMs(): number {
    return this.config.get<number>('TURNSTILE_TIMEOUT_MS', 5000);
  }

  get turnstileAllowedHostnames(): string[] {
    return this.config
      .get<string>('TURNSTILE_ALLOWED_HOSTNAMES', '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }

  // Phase 6 configuration getters
  get economicCalendarProvider(): 'MOCK' | 'MANUAL_IMPORT' | 'TRADING_ECONOMICS' {
    return this.config.get<'MOCK' | 'MANUAL_IMPORT' | 'TRADING_ECONOMICS'>(
      'ECONOMIC_CALENDAR_PROVIDER',
      'MOCK',
    );
  }

  get tradingEconomicsApiKey(): string {
    return this.config.get<string>('TRADING_ECONOMICS_API_KEY', '').trim();
  }

  get calendarSyncIntervalMs(): number {
    return this.config.get<number>('CALENDAR_SYNC_INTERVAL_MS', 900000);
  }

  get calendarHighImpactCurrencies(): string[] {
    return this.config
      .get<string>('CALENDAR_HIGH_IMPACT_CURRENCIES', 'USD')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
  }

  get calendarRequestTimeoutMs(): number {
    return this.config.get<number>('CALENDAR_REQUEST_TIMEOUT_MS', 8000);
  }

  get calendarMaxRangeDays(): number {
    return this.config.get<number>('CALENDAR_MAX_RANGE_DAYS', 31);
  }

  get newsAlertReconcileMs(): number {
    return this.config.get<number>('NEWS_ALERT_RECONCILE_MS', 60000);
  }

  get newsAlertMaxRulesPerUser(): number {
    return this.config.get<number>('NEWS_ALERT_MAX_RULES_PER_USER', 20);
  }

  get vipReconcileIntervalMs(): number {
    return this.config.get<number>('VIP_RECONCILE_INTERVAL_MS', 900000);
  }

  get workersEmbeddedEnabled(): boolean {
    return this.config.get<boolean>('WORKERS_EMBEDDED_ENABLED', false);
  }

  get telegramEnabled(): boolean {
    return this.config.get<boolean>('TELEGRAM_ENABLED', false);
  }

  get telegramDeliveryMode(): 'MOCK' | 'POLLING' | 'WEBHOOK' {
    return this.config.get<'MOCK' | 'POLLING' | 'WEBHOOK'>('TELEGRAM_DELIVERY_MODE', 'MOCK');
  }

  get telegramBotToken(): string {
    return this.config.get<string>('TELEGRAM_BOT_TOKEN', '').trim();
  }

  get telegramBotUsername(): string {
    return this.config.get<string>('TELEGRAM_BOT_USERNAME', '').trim();
  }

  get telegramWebhookSecret(): string {
    return this.config.get<string>('TELEGRAM_WEBHOOK_SECRET', '').trim();
  }

  get telegramVipChatId(): string {
    return this.config.get<string>('TELEGRAM_VIP_CHAT_ID', '').trim();
  }

  get telegramLinkTtlMin(): number {
    return this.config.get<number>('TELEGRAM_LINK_TTL_MIN', 10);
  }

  get journalCsvMaxBytes(): number {
    return this.config.get<number>('JOURNAL_CSV_MAX_BYTES', 1048576);
  }

  get journalCsvMaxRows(): number {
    return this.config.get<number>('JOURNAL_CSV_MAX_ROWS', 500);
  }

  get analyticsCacheTtlSec(): number {
    return this.config.get<number>('ANALYTICS_CACHE_TTL_SEC', 60);
  }

  // Phase 1: XAUUSD DEMO-only MT5 EA Bridge getters
  get eaConnectorEnabled(): boolean {
    return this.config.get<boolean>('EA_CONNECTOR_ENABLED', false);
  }

  get eaDemoOnly(): boolean {
    return this.config.get<boolean>('EA_DEMO_ONLY', true);
  }

  get eaDemoTradingEnabled(): boolean {
    return this.config.get<boolean>('EA_DEMO_TRADING_ENABLED', false);
  }

  get eaTokenTtlDays(): number {
    return this.config.get<number>('EA_TOKEN_TTL_DAYS', 90);
  }

  get eaEnrollmentTtlMin(): number {
    return this.config.get<number>('EA_ENROLLMENT_TTL_MIN', 15);
  }

  get eaCommandPollIntervalMs(): number {
    return this.config.get<number>('EA_COMMAND_POLL_INTERVAL_MS', 2000);
  }

  get eaHeartbeatIntervalMs(): number {
    return this.config.get<number>('EA_HEARTBEAT_INTERVAL_MS', 10000);
  }

  get eaHeartbeatStaleMs(): number {
    return this.config.get<number>('EA_HEARTBEAT_STALE_MS', 45000);
  }

  get eaTimestampSkewSec(): number {
    return this.config.get<number>('EA_TIMESTAMP_SKEW_SEC', 60);
  }

  get eaRequireHttps(): boolean {
    return this.config.get<boolean>('EA_REQUIRE_HTTPS', this.isDeployed);
  }

  get xauusdTradingEnabled(): boolean {
    return this.config.get<boolean>('XAUUSD_TRADING_ENABLED', true);
  }

  get tradingRequireStopLoss(): boolean {
    return this.config.get<boolean>('TRADING_REQUIRE_STOP_LOSS', true);
  }

  get tradingRequireTakeProfit(): boolean {
    return this.config.get<boolean>('TRADING_REQUIRE_TAKE_PROFIT', false);
  }

  get tradingDefaultLot(): number {
    return this.config.get<number>('TRADING_DEFAULT_LOT', 0.01);
  }

  get tradingMaxLotDefault(): number {
    return this.config.get<number>('TRADING_MAX_LOT_DEFAULT', 0.1);
  }

  get tradingMaxPositionsDefault(): number {
    return this.config.get<number>('TRADING_MAX_POSITIONS_DEFAULT', 3);
  }

  get tradingMaxPendingOrdersDefault(): number {
    return this.config.get<number>('TRADING_MAX_PENDING_ORDERS_DEFAULT', 3);
  }

  get tradingExecutionLockTtlSec(): number {
    return this.config.get<number>('TRADING_EXECUTION_LOCK_TTL_SEC', 45);
  }
}
