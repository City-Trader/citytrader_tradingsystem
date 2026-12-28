process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.MARKET_STORE_DRIVER = process.env.MARKET_STORE_DRIVER || 'memory';
process.env.CACHE_DRIVER = process.env.CACHE_DRIVER || 'memory';
process.env.MARKET_DATA_PROVIDER = process.env.MARKET_DATA_PROVIDER || 'MOCK';
process.env.MARKET_WS_PUBLIC_MOCK = process.env.MARKET_WS_PUBLIC_MOCK || 'true';
process.env.MOCK_TICK_INTERVAL_MS = process.env.MOCK_TICK_INTERVAL_MS || '120';
process.env.MOCK_HISTORICAL_BARS = process.env.MOCK_HISTORICAL_BARS || '520';
process.env.WS_MAX_SUBSCRIPTIONS_PER_CLIENT = process.env.WS_MAX_SUBSCRIPTIONS_PER_CLIENT || '2';
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET || 'test-e2e-jwt-secret-minimum-32-characters-long';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
process.env.LOG_PRETTY = process.env.LOG_PRETTY || 'false';
