process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.MARKET_STORE_DRIVER = process.env.MARKET_STORE_DRIVER || 'memory';
process.env.CACHE_DRIVER = process.env.CACHE_DRIVER || 'memory';
process.env.MARKET_DATA_PROVIDER = process.env.MARKET_DATA_PROVIDER || 'MOCK';
process.env.MARKET_WS_PUBLIC_MOCK = process.env.MARKET_WS_PUBLIC_MOCK || 'true';
process.env.MARKET_ACCESS_POLICY = process.env.MARKET_ACCESS_POLICY || 'PUBLIC_MOCK';
process.env.EMAIL_PROVIDER = process.env.EMAIL_PROVIDER || 'TEST';
process.env.IB_VERIFICATION_PROVIDER = process.env.IB_VERIFICATION_PROVIDER || 'MANUAL';
process.env.SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY =
  process.env.SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY || 'true';
process.env.MOCK_TICK_INTERVAL_MS = process.env.MOCK_TICK_INTERVAL_MS || '120';
process.env.MOCK_HISTORICAL_BARS = process.env.MOCK_HISTORICAL_BARS || '520';
process.env.WS_MAX_SUBSCRIPTIONS_PER_CLIENT = process.env.WS_MAX_SUBSCRIPTIONS_PER_CLIENT || '2';
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET || 'test-e2e-jwt-access-secret-minimum-32-chars-long';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET || 'test-e2e-jwt-refresh-secret-distinct-32-chars-long';
process.env.JWT_ISSUER = process.env.JWT_ISSUER || 'bui-help-trading-api';
process.env.JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'bui-help-trading-web';
process.env.EMAIL_RESEND_COOLDOWN_SEC = process.env.EMAIL_RESEND_COOLDOWN_SEC || '60';
process.env.CORS_ORIGINS = process.env.CORS_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000';
process.env.TELEGRAM_WEBHOOK_SECRET =
  process.env.TELEGRAM_WEBHOOK_SECRET || 'e2e-telegram-webhook-secret-2026';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
process.env.LOG_PRETTY = process.env.LOG_PRETTY || 'false';
