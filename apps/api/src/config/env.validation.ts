import { MarketDataProviderType, PriceBasis } from '@bui-help/shared-types';
import Joi from 'joi';

const LIVE_TRADING_ACK_PHRASE = 'I_APPROVE_LIVE_TRADING_IN_PRODUCTION';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'staging', 'production').default('development'),
  APP_NAME: Joi.string().default('bui-help-trading-api'),
  APP_PORT: Joi.number().port().default(4000),
  LOG_LEVEL: Joi.string().valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent').default('info'),
  LOG_PRETTY: Joi.boolean().default(false),
  SWAGGER_ENABLED: Joi.boolean().default(true),

  CORS_ORIGINS: Joi.string().default('http://localhost:3000,http://127.0.0.1:3000'),
  CORS_PREVIEW_ORIGIN_REGEX: Joi.string().allow('').default(''),
  THROTTLE_TTL_MS: Joi.number().integer().min(1000).default(60000),
  THROTTLE_LIMIT: Joi.number().integer().min(1).default(120),
  JWT_ACCESS_SECRET: Joi.string().min(16).default('dev-only-jwt-secret-change-in-production-32chars'),
  JWT_ACCESS_EXPIRES_IN: Joi.string().default('15m'),

  MARKET_STORE_DRIVER: Joi.string().valid('prisma', 'memory').default('prisma'),
  CACHE_DRIVER: Joi.string().valid('redis', 'memory').default('redis'),

  DATABASE_URL: Joi.string().allow('').default(''),
  REDIS_URL: Joi.string().allow('').default('redis://localhost:6379'),
  REDIS_HOST: Joi.string().default('localhost'),
  REDIS_PORT: Joi.number().port().default(6379),
  REDIS_PASSWORD: Joi.string().allow('').default(''),
  REDIS_KEY_PREFIX: Joi.string().default('buihelp:'),

  MARKET_DATA_PROVIDER: Joi.string()
    .valid(...Object.values(MarketDataProviderType))
    .default(MarketDataProviderType.MOCK),
  MARKET_BROKER_SERVER: Joi.string().default('MOCK-DEMO-01'),
  MARKET_PRICE_BASIS: Joi.string()
    .valid(...Object.values(PriceBasis))
    .default(PriceBasis.BID),
  MARKET_ENABLED_SYMBOLS: Joi.string().default('XAUUSD'),
  MARKET_CANDLE_DEFAULT_LIMIT: Joi.number().integer().min(1).max(1000).default(500),
  MARKET_CANDLE_MAX_LIMIT: Joi.number().integer().min(1).max(5000).default(1000),
  MARKET_CANDLE_CACHE_TTL_SEC: Joi.number().integer().min(1).max(3600).default(30),
  MARKET_QUOTE_DELAYED_MS: Joi.number().integer().min(500).default(5000),
  MARKET_QUOTE_STALE_MS: Joi.number().integer().min(1000).default(15000),
  MARKET_OUT_OF_ORDER_WINDOW_MS: Joi.number().integer().min(0).default(5000),
  MARKET_DUPLICATE_WINDOW_SIZE: Joi.number().integer().min(100).default(5000),
  MARKET_REPLAY_BUFFER_SIZE: Joi.number().integer().min(50).max(5000).default(500),

  MOCK_TICK_INTERVAL_MS: Joi.number().integer().min(50).max(60000).default(500),
  MOCK_SEED: Joi.number().integer().default(20261228),
  MOCK_BASE_PRICE_XAUUSD: Joi.number().positive().default(3635.99),
  MOCK_SPREAD_XAUUSD: Joi.number().positive().default(0.3),
  MOCK_HISTORICAL_BARS: Joi.number().integer().min(50).max(2000).default(600),
  MOCK_IGNORE_MARKET_HOURS: Joi.boolean().default(true),

  MARKET_WS_PUBLIC_MOCK: Joi.boolean().default(true),
  WS_MAX_SUBSCRIPTIONS_PER_CLIENT: Joi.number().integer().min(1).max(100).default(10),
  WS_SLOW_CLIENT_MAX_BUFFERED_BYTES: Joi.number().integer().min(16384).default(262144),
  WS_HEARTBEAT_INTERVAL_MS: Joi.number().integer().min(5000).default(15000),
  WS_ENABLE_REDIS_ADAPTER: Joi.boolean().default(true),

  LIRUNEX_API_BASE_URL: Joi.string().allow('').default(''),
  LIRUNEX_API_KEY: Joi.string().allow('').default(''),
  LIRUNEX_API_SECRET: Joi.string().allow('').default(''),
  LIRUNEX_IB_PARTNER_ID: Joi.string().allow('').default(''),
  METAAPI_TOKEN: Joi.string().allow('').default(''),
  METAAPI_ACCOUNT_ID: Joi.string().allow('').default(''),
  MT5_BRIDGE_URL: Joi.string().allow('').default(''),
  MT5_BRIDGE_HMAC_SECRET: Joi.string().allow('').default(''),

  GLOBAL_TRADING_ENABLED: Joi.boolean().default(false),
  LIVE_TRADING_ENABLED: Joi.boolean().default(false),
  LIVE_TRADING_ACK: Joi.string().allow('').default(''),
})
  .custom((env: Record<string, unknown>, helpers) => {
    const isProd = env.NODE_ENV === 'production';

    if (isProd) {
      if (env.MARKET_STORE_DRIVER === 'memory') {
        return helpers.error('any.invalid', {
          message: 'MARKET_STORE_DRIVER=memory is forbidden in production.',
        });
      }
      if (env.CACHE_DRIVER === 'memory') {
        return helpers.error('any.invalid', {
          message: 'CACHE_DRIVER=memory is forbidden in production.',
        });
      }
      if (env.MARKET_WS_PUBLIC_MOCK === true) {
        return helpers.error('any.invalid', {
          message: 'MARKET_WS_PUBLIC_MOCK=true is forbidden in production.',
        });
      }
      const cors = String(env.CORS_ORIGINS ?? '');
      if (cors.split(',').some((o) => o.trim() === '*')) {
        return helpers.error('any.invalid', {
          message: 'Wildcard CORS_ORIGINS (*) is forbidden in production.',
        });
      }
      const previewRegex = String(env.CORS_PREVIEW_ORIGIN_REGEX ?? '').trim();
      if (previewRegex !== '') {
        if (!previewRegex.startsWith('^') || !previewRegex.endsWith('$')) {
          return helpers.error('any.invalid', {
            message: 'CORS_PREVIEW_ORIGIN_REGEX must be strictly anchored with ^ and $.',
          });
        }
        try {
          new RegExp(previewRegex);
        } catch {
          return helpers.error('any.invalid', {
            message: 'CORS_PREVIEW_ORIGIN_REGEX is not a valid regular expression.',
          });
        }
      }
      const secret = String(env.JWT_ACCESS_SECRET ?? '');
      if (
        secret.length < 32 ||
        secret.includes('replace-with') ||
        secret.includes('dev-only')
      ) {
        return helpers.error('any.invalid', {
          message: 'JWT_ACCESS_SECRET must be a strong secret (>= 32 chars) in production.',
        });
      }
      if (!env.DATABASE_URL || String(env.DATABASE_URL).trim() === '') {
        return helpers.error('any.invalid', {
          message: 'DATABASE_URL is required in production.',
        });
      }
    }

    if (env.LIVE_TRADING_ENABLED === true && env.LIVE_TRADING_ACK !== LIVE_TRADING_ACK_PHRASE) {
      return helpers.error('any.invalid', {
        message: 'LIVE_TRADING_ENABLED=true requires explicit LIVE_TRADING_ACK confirmation.',
      });
    }

    if (env.MARKET_STORE_DRIVER === 'prisma' && !env.DATABASE_URL && isProd) {
      return helpers.error('any.invalid', {
        message: 'DATABASE_URL must be configured when MARKET_STORE_DRIVER=prisma.',
      });
    }

    return env;
  })
  .messages({
    'any.invalid': '{{#message}}',
  });
