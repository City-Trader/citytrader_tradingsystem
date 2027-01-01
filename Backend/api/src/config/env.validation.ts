import {
  MarketAccessPolicy,
  MarketDataProviderType,
  PriceBasis,
} from '@bui-help/shared-types';
import Joi from 'joi';

const LIVE_TRADING_ACK_PHRASE = 'I_APPROVE_LIVE_TRADING_IN_PRODUCTION';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'staging', 'production').default('development'),
  APP_NAME: Joi.string().default('bui-help-trading-api'),
  APP_PORT: Joi.number().port().default(4000),
  APP_FRONTEND_URL: Joi.string().uri({ scheme: ['http', 'https'] }).default('http://localhost:3000'),
  LOG_LEVEL: Joi.string().valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent').default('info'),
  LOG_PRETTY: Joi.boolean().default(false),
  SWAGGER_ENABLED: Joi.boolean().default(true),
  SWAGGER_PROTECT_TOKEN: Joi.string().allow('').default(''),
  TRUST_PROXY: Joi.string().allow('').default(''),
  HTTP_JSON_LIMIT: Joi.string()
    .pattern(/^\d+(b|kb|mb)$/i)
    .default('1mb'),

  SEED_DEV_ACCOUNTS: Joi.boolean().default(false),
  DEV_SEED_PASSWORD: Joi.string().allow('').default(''),

  CORS_ORIGINS: Joi.string().default('http://localhost:3000,http://127.0.0.1:3000'),
  CORS_PREVIEW_ORIGIN_REGEX: Joi.string().allow('').default(''),
  THROTTLE_TTL_MS: Joi.number().integer().min(1000).default(60000),
  THROTTLE_LIMIT: Joi.number().integer().min(1).default(120),

  // Cloudflare Edge Proxy & Turnstile Bot Protection
  CLOUDFLARE_PROXY_ENABLED: Joi.boolean().default(false),
  TURNSTILE_ENABLED: Joi.boolean().default(false),
  CLOUDFLARE_TURNSTILE_SECRET_KEY: Joi.string().allow('').default(''),
  TURNSTILE_VERIFY_URL: Joi.string()
    .uri({ scheme: ['https'] })
    .default('https://challenges.cloudflare.com/turnstile/v0/siteverify'),
  TURNSTILE_TIMEOUT_MS: Joi.number().integer().min(1000).max(15000).default(5000),
  TURNSTILE_ALLOWED_HOSTNAMES: Joi.string().allow('').default(''),

  // JWT & Refresh Session Security (Phase 3)
  JWT_ACCESS_SECRET: Joi.string()
    .min(16)
    .default('dev-only-jwt-access-secret-change-in-production-32chars'),
  JWT_REFRESH_SECRET: Joi.string()
    .min(16)
    .default('dev-only-jwt-refresh-secret-change-in-production-32chars'),
  JWT_ISSUER: Joi.string().min(1).default('bui-help-trading-api'),
  JWT_AUDIENCE: Joi.string().min(1).default('bui-help-trading-web'),
  JWT_ACCESS_TTL: Joi.string().default(''),
  JWT_ACCESS_EXPIRES_IN: Joi.string().default('15m'),
  JWT_REFRESH_TTL: Joi.string().default('7d'),

  REFRESH_COOKIE_NAME: Joi.string().default('buihelp_refresh_token'),
  REFRESH_COOKIE_SAME_SITE: Joi.string().valid('lax', 'strict', 'none').default('lax'),
  REFRESH_COOKIE_SECURE: Joi.boolean().optional(),
  REFRESH_COOKIE_DOMAIN: Joi.string().allow('').default(''),

  // Email & Challenge Tokens (Phase 3)
  EMAIL_PROVIDER: Joi.string().valid('DEV', 'SMTP', 'TEST').default('DEV'),
  EMAIL_TOKEN_TTL_MIN: Joi.number().integer().min(1).max(1440).default(30),
  EMAIL_RESEND_COOLDOWN_SEC: Joi.number().integer().min(1).max(3600).default(60),
  EMAIL_MAX_ATTEMPTS: Joi.number().integer().min(1).max(20).default(5),
  PASSWORD_RESET_TTL_MIN: Joi.number().integer().min(1).max(1440).default(30),
  SMTP_HOST: Joi.string().allow('').default(''),
  SMTP_PORT: Joi.number().port().default(587),
  SMTP_SECURE: Joi.boolean().default(false),
  SMTP_USER: Joi.string().allow('').default(''),
  SMTP_PASSWORD: Joi.string().allow('').default(''),
  EMAIL_FROM: Joi.string().allow('').default('noreply@buihelp.local'),

  // IB Verification (Phase 3)
  IB_VERIFICATION_PROVIDER: Joi.string()
    .valid('MANUAL', 'LIRUNEX_PARTNER_API', 'MOCK')
    .default('MANUAL'),
  IB_SUBMIT_RATE_LIMIT_PER_HOUR: Joi.number().integer().min(1).max(100).default(5),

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
  MARKET_ACCESS_POLICY: Joi.string()
    .valid(...Object.values(MarketAccessPolicy))
    .optional(),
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
  MT5_BRIDGE_TIMEOUT_MS: Joi.number().integer().min(500).max(60000).default(5000),
  MT5_BRIDGE_RECONNECT_MAX_MS: Joi.number().integer().min(1000).max(300000).default(30000),

  // Phase 6.1: MetaRPC NodeMT5 (read-only shared demo market feed — disabled by default)
  METARPC_ENABLED: Joi.boolean().default(false),
  METARPC_ALLOW_TERMINAL_CREATION: Joi.boolean().default(false),
  METARPC_DEMO_ONLY: Joi.boolean().valid(true).default(true),
  METARPC_READ_ONLY: Joi.boolean().valid(true).default(true),
  MRPC_API_KEY: Joi.string().allow('').default(''),
  METARPC_HOST: Joi.string().trim().min(1).default('mt5.mrpc.pro'),
  METARPC_PORT: Joi.number().port().default(443),
  METARPC_TERMINAL_ID: Joi.string().allow('').default(''),
  METARPC_TERMINAL_EXPIRATION_MIN: Joi.number().integer().min(1).max(1440).default(60),
  METARPC_DELETE_ON_DISCONNECT: Joi.boolean().default(false),
  METARPC_SERVER: Joi.string().allow('').default(''),
  METARPC_LOGIN: Joi.string().allow('').default(''),
  METARPC_INVESTOR_PASSWORD: Joi.string().allow('').default(''),
  METARPC_SYMBOL_MAP_JSON: Joi.string().default('{}'),
  METARPC_CALL_TIMEOUT_MS: Joi.number().integer().min(1000).max(60000).default(10000),
  METARPC_RECONNECT_MAX_MS: Joi.number().integer().min(1000).max(300000).default(30000),
  METARPC_MAX_RECONNECT_ATTEMPTS: Joi.number().integer().min(1).max(100).default(10),
  METARPC_LOCK_TTL_SEC: Joi.number().integer().min(10).max(300).default(30),
  METARPC_LOCK_RENEW_MS: Joi.number().integer().min(2000).max(120000).default(10000),
  METARPC_HISTORY_MAX_LOOKBACK_DAYS: Joi.number().integer().min(1).max(365).default(90),
  METARPC_SYMBOL_CACHE_TTL_SEC: Joi.number().integer().min(10).max(86400).default(600),
  METARPC_REST_MAX_REQUESTS_PER_MINUTE: Joi.number().integer().min(10).max(300).default(240),
  METARPC_REST_RESERVED_RPM: Joi.number().integer().min(0).max(120).default(30),

  // Phase 4: Signal Engine, Key Levels & Risk Management
  SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY: Joi.boolean().default(false),
  SIGNALS_OUTBOX_POLL_MS: Joi.number().integer().min(100).max(60000).default(1000),
  SIGNALS_REPLAY_BUFFER_SIZE: Joi.number().integer().min(50).max(5000).default(500),
  SIGNAL_EVAL_ON_CANDLE_CLOSE_ONLY: Joi.boolean().default(true),
  KEY_LEVELS_MIN_PREV_SESSION_BARS: Joi.number().integer().min(1).max(1440).default(1),
  KEY_LEVELS_RECOMPUTE_INTERVAL_MS: Joi.number().integer().min(250).max(60000).default(2000),
  RISK_USD_TO_USC_RATE: Joi.number().positive().default(100),

  // Phase 5: MT5 Account Management & Simulated Demo Trade Manager
  TRADING_ACCOUNT_PROVIDER: Joi.string()
    .valid(...Object.values(MarketDataProviderType))
    .default(MarketDataProviderType.MOCK),
  CREDENTIAL_ENCRYPTION_KEY: Joi.string().allow('').default(''),
  CREDENTIAL_ENCRYPTION_KEY_VERSION: Joi.number().integer().min(1).max(1000).default(1),
  TRADING_PREVIEW_TTL_SEC: Joi.number().integer().min(10).max(600).default(60),
  TRADING_MAX_DATA_AGE_MS: Joi.number().integer().min(1000).max(300000).default(30000),
  // Simulated demo actions default true only outside production (never enables live trading).
  DEMO_SIMULATED_TRADING_ENABLED: Joi.boolean().when('NODE_ENV', {
    is: 'production',
    then: Joi.valid(false).default(false),
    otherwise: Joi.boolean().default(true),
  }),

  // Phase 6: Economic Calendar, News Alerts, BullMQ Workers, Telegram, Journal & Analytics
  ECONOMIC_CALENDAR_PROVIDER: Joi.string()
    .valid('MOCK', 'MANUAL_IMPORT', 'TRADING_ECONOMICS')
    .default('MOCK'),
  TRADING_ECONOMICS_API_KEY: Joi.string().allow('').default(''),
  CALENDAR_SYNC_INTERVAL_MS: Joi.number().integer().min(60000).max(86400000).default(900000),
  CALENDAR_HIGH_IMPACT_CURRENCIES: Joi.string().default('USD'),
  CALENDAR_REQUEST_TIMEOUT_MS: Joi.number().integer().min(1000).max(30000).default(8000),
  CALENDAR_MAX_RANGE_DAYS: Joi.number().integer().min(1).max(90).default(31),

  NEWS_ALERT_RECONCILE_MS: Joi.number().integer().min(10000).max(3600000).default(60000),
  NEWS_ALERT_MAX_RULES_PER_USER: Joi.number().integer().min(1).max(100).default(20),
  VIP_RECONCILE_INTERVAL_MS: Joi.number().integer().min(60000).max(86400000).default(900000),
  WORKERS_EMBEDDED_ENABLED: Joi.boolean().default(false),

  TELEGRAM_ENABLED: Joi.boolean().default(false),
  TELEGRAM_DELIVERY_MODE: Joi.string().valid('MOCK', 'POLLING', 'WEBHOOK').default('MOCK'),
  TELEGRAM_BOT_TOKEN: Joi.string().allow('').default(''),
  TELEGRAM_BOT_USERNAME: Joi.string().allow('').default(''),
  TELEGRAM_WEBHOOK_SECRET: Joi.string().allow('').default(''),
  TELEGRAM_VIP_CHAT_ID: Joi.string().allow('').default(''),
  TELEGRAM_LINK_TTL_MIN: Joi.number().integer().min(1).max(60).default(10),

  JOURNAL_CSV_MAX_BYTES: Joi.number().integer().min(1024).max(5242880).default(1048576),
  JOURNAL_CSV_MAX_ROWS: Joi.number().integer().min(1).max(5000).default(500),
  ANALYTICS_CACHE_TTL_SEC: Joi.number().integer().min(5).max(3600).default(60),

  GLOBAL_TRADING_ENABLED: Joi.boolean().default(false),
  LIVE_TRADING_ENABLED: Joi.boolean().default(false),
  LIVE_TRADING_ACK: Joi.string().allow('').default(''),
  METRICS_TOKEN: Joi.string().allow('').default(''),

  // Phase 1: XAUUSD DEMO-only MT5 EA Bridge (independent of live trading; live always blocked)
  EA_CONNECTOR_ENABLED: Joi.boolean().default(false),
  EA_DEMO_ONLY: Joi.boolean().valid(true).default(true),
  EA_DEMO_TRADING_ENABLED: Joi.boolean().default(false),
  EA_TOKEN_TTL_DAYS: Joi.number().integer().min(1).max(365).default(90),
  EA_ENROLLMENT_TTL_MIN: Joi.number().integer().min(5).max(60).default(15),
  EA_COMMAND_POLL_INTERVAL_MS: Joi.number().integer().min(500).max(30000).default(2000),
  EA_HEARTBEAT_INTERVAL_MS: Joi.number().integer().min(2000).max(120000).default(10000),
  EA_HEARTBEAT_STALE_MS: Joi.number().integer().min(5000).max(300000).default(45000),
  EA_TIMESTAMP_SKEW_SEC: Joi.number().integer().min(15).max(300).default(60),
  EA_REQUIRE_HTTPS: Joi.boolean().when('NODE_ENV', {
    is: Joi.valid('staging', 'production'),
    then: Joi.valid(true).default(true),
    otherwise: Joi.boolean().default(false),
  }),
  EA_REQUIRE_HMAC: Joi.boolean().valid(true).default(true),
  EA_REQUIRE_NONCE: Joi.boolean().valid(true).default(true),
  GOLD_HISTORY_SYNC_ENABLED: Joi.boolean().default(true),
  XAUUSD_TRADING_ENABLED: Joi.boolean().default(true),
  TRADING_REQUIRE_STOP_LOSS: Joi.boolean().default(true),
  TRADING_REQUIRE_TAKE_PROFIT: Joi.boolean().default(false),
  TRADING_DEFAULT_LOT: Joi.number().positive().max(1).default(0.01),
  TRADING_MAX_LOT_DEFAULT: Joi.number().positive().max(10).default(0.1),
  TRADING_MAX_POSITIONS_DEFAULT: Joi.number().integer().min(1).max(20).default(3),
  TRADING_MAX_PENDING_ORDERS_DEFAULT: Joi.number().integer().min(1).max(20).default(3),
  TRADING_EXECUTION_LOCK_TTL_SEC: Joi.number().integer().min(10).max(180).default(45),
  TRADING_EXECUTION_LOCK_ENABLED: Joi.boolean().valid(true).default(true),
  TRADING_IDEMPOTENCY_ENABLED: Joi.boolean().valid(true).default(true),
})
  .custom((env: Record<string, unknown>, helpers) => {
    const isProd = env.NODE_ENV === 'production';
    const isStaging = env.NODE_ENV === 'staging';
    const isDeployed = isProd || isStaging;

    if (
      env.SEED_DEV_ACCOUNTS === true &&
      !isDeployed &&
      String(env.DEV_SEED_PASSWORD ?? '').trim().length < 12
    ) {
      return helpers.error('any.invalid', {
        message: 'DEV_SEED_PASSWORD (>= 12 chars) is required when SEED_DEV_ACCOUNTS=true.',
      });
    }

    if (
      env.REFRESH_COOKIE_SAME_SITE === 'none' &&
      (env.REFRESH_COOKIE_SECURE === false || (!isDeployed && env.REFRESH_COOKIE_SECURE !== true))
    ) {
      return helpers.error('any.invalid', {
        message: 'REFRESH_COOKIE_SAME_SITE=none requires REFRESH_COOKIE_SECURE=true.',
      });
    }

    if (isDeployed) {
      const envLabel = isProd ? 'production' : 'staging';
      if (env.SEED_DEV_ACCOUNTS === true) {
        return helpers.error('any.invalid', {
          message: `SEED_DEV_ACCOUNTS=true is forbidden in ${envLabel}.`,
        });
      }
      const trustProxy = String(env.TRUST_PROXY ?? '').trim().toLowerCase();
      if (trustProxy === 'true' || trustProxy === '*') {
        return helpers.error('any.invalid', {
          message: `TRUST_PROXY must be an explicit hop count, IP/CIDR list, or loopback/uniquelocal preset (not "${trustProxy}") in ${envLabel}.`,
        });
      }
      const swaggerToken = String(env.SWAGGER_PROTECT_TOKEN ?? '').trim();
      if (swaggerToken !== '' && swaggerToken.length < 16) {
        return helpers.error('any.invalid', {
          message: `SWAGGER_PROTECT_TOKEN must be at least 16 characters when configured in ${envLabel}.`,
        });
      }
      if (env.MARKET_STORE_DRIVER === 'memory') {
        return helpers.error('any.invalid', {
          message: `MARKET_STORE_DRIVER=memory is forbidden in ${envLabel}.`,
        });
      }
      if (env.CACHE_DRIVER === 'memory') {
        return helpers.error('any.invalid', {
          message: `CACHE_DRIVER=memory is forbidden in ${envLabel}.`,
        });
      }
      if (env.MARKET_WS_PUBLIC_MOCK === true) {
        return helpers.error('any.invalid', {
          message: `MARKET_WS_PUBLIC_MOCK=true is forbidden in ${envLabel}.`,
        });
      }
      if (env.MARKET_ACCESS_POLICY === MarketAccessPolicy.PUBLIC_MOCK) {
        return helpers.error('any.invalid', {
          message: `MARKET_ACCESS_POLICY=PUBLIC_MOCK is forbidden in ${envLabel}.`,
        });
      }
      if (env.IB_VERIFICATION_PROVIDER === 'MOCK') {
        return helpers.error('any.invalid', {
          message: `IB_VERIFICATION_PROVIDER=MOCK is forbidden in ${envLabel}.`,
        });
      }
      if (env.SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY === true) {
        return helpers.error('any.invalid', {
          message: `SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY=true is forbidden in ${envLabel}.`,
        });
      }
      if (isProd && env.DEMO_SIMULATED_TRADING_ENABLED === true) {
        return helpers.error('any.invalid', {
          message: 'DEMO_SIMULATED_TRADING_ENABLED=true is forbidden in production.',
        });
      }
      const encKey = String(env.CREDENTIAL_ENCRYPTION_KEY ?? '').trim();
      if (
        (env.TRADING_ACCOUNT_PROVIDER !== MarketDataProviderType.MOCK || encKey !== '') &&
        (encKey.length < 32 || encKey.includes('dev-only') || encKey.includes('replace-with'))
      ) {
        return helpers.error('any.invalid', {
          message:
            `CREDENTIAL_ENCRYPTION_KEY must be a strong secret (>= 32 chars) in ${envLabel}.`,
        });
      }
      if (env.TELEGRAM_ENABLED === true && env.TELEGRAM_DELIVERY_MODE === 'MOCK') {
        return helpers.error('any.invalid', {
          message: `TELEGRAM_DELIVERY_MODE=MOCK is forbidden when TELEGRAM_ENABLED=true in ${envLabel}.`,
        });
      }
      if (env.TELEGRAM_ENABLED === true && env.TELEGRAM_DELIVERY_MODE === 'POLLING') {
        return helpers.error('any.invalid', {
          message: `TELEGRAM_DELIVERY_MODE=POLLING is forbidden in ${envLabel}; use WEBHOOK over HTTPS.`,
        });
      }
      if (env.TELEGRAM_ENABLED === true && env.TELEGRAM_DELIVERY_MODE === 'WEBHOOK') {
        if (!String(env.TELEGRAM_BOT_TOKEN ?? '').trim() || String(env.TELEGRAM_WEBHOOK_SECRET ?? '').trim().length < 16) {
          return helpers.error('any.invalid', {
            message: `TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET (>= 16 chars) are required for Telegram webhook in ${envLabel}.`,
          });
        }
      }
      if (env.EMAIL_PROVIDER === 'DEV' || env.EMAIL_PROVIDER === 'TEST') {
        return helpers.error('any.invalid', {
          message: `EMAIL_PROVIDER=DEV/TEST is forbidden in ${envLabel}. Configure SMTP.`,
        });
      }
      if (env.EMAIL_PROVIDER === 'SMTP' && !String(env.SMTP_HOST ?? '').trim()) {
        return helpers.error('any.invalid', {
          message: `SMTP_HOST is required when EMAIL_PROVIDER=SMTP in ${envLabel}.`,
        });
      }
      if (env.REFRESH_COOKIE_SECURE === false) {
        return helpers.error('any.invalid', {
          message: `REFRESH_COOKIE_SECURE=false is forbidden in ${envLabel}.`,
        });
      }
      const cors = String(env.CORS_ORIGINS ?? '');
      if (cors.split(',').some((o) => o.trim() === '*')) {
        return helpers.error('any.invalid', {
          message: `Wildcard CORS_ORIGINS (*) is forbidden in ${envLabel}.`,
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
      const accessSecret = String(env.JWT_ACCESS_SECRET ?? '');
      if (
        accessSecret.length < 32 ||
        accessSecret.includes('replace-with') ||
        accessSecret.includes('dev-only')
      ) {
        return helpers.error('any.invalid', {
          message: `JWT_ACCESS_SECRET must be a strong secret (>= 32 chars) in ${envLabel}.`,
        });
      }
      const refreshSecret = String(env.JWT_REFRESH_SECRET ?? '');
      if (
        refreshSecret.length < 32 ||
        refreshSecret.includes('replace-with') ||
        refreshSecret.includes('dev-only')
      ) {
        return helpers.error('any.invalid', {
          message: `JWT_REFRESH_SECRET must be a strong secret (>= 32 chars) in ${envLabel}.`,
        });
      }
      if (accessSecret === refreshSecret) {
        return helpers.error('any.invalid', {
          message: `JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in ${envLabel}.`,
        });
      }
      if (!env.DATABASE_URL || String(env.DATABASE_URL).trim() === '') {
        return helpers.error('any.invalid', {
          message: `DATABASE_URL is required in ${envLabel}.`,
        });
      }
      if (env.TURNSTILE_ENABLED === true) {
        const tsSecret = String(env.CLOUDFLARE_TURNSTILE_SECRET_KEY ?? '').trim();
        if (
          tsSecret.length < 16 ||
          tsSecret.includes('replace-with') ||
          tsSecret.includes('dev-only')
        ) {
          return helpers.error('any.invalid', {
            message: `CLOUDFLARE_TURNSTILE_SECRET_KEY must be a valid secret (>= 16 chars) when TURNSTILE_ENABLED=true in ${envLabel}.`,
          });
        }
      }
    }

    if (
      !isDeployed &&
      env.TURNSTILE_ENABLED === true &&
      String(env.CLOUDFLARE_TURNSTILE_SECRET_KEY ?? '').trim().length < 16
    ) {
      return helpers.error('any.invalid', {
        message: 'CLOUDFLARE_TURNSTILE_SECRET_KEY (>= 16 chars) is required when TURNSTILE_ENABLED=true.',
      });
    }

    if (env.LIVE_TRADING_ENABLED === true && env.LIVE_TRADING_ACK !== LIVE_TRADING_ACK_PHRASE) {
      return helpers.error('any.invalid', {
        message: 'LIVE_TRADING_ENABLED=true requires explicit LIVE_TRADING_ACK confirmation.',
      });
    }

    if (env.MARKET_STORE_DRIVER === 'prisma' && !env.DATABASE_URL && isDeployed) {
      return helpers.error('any.invalid', {
        message: 'DATABASE_URL must be configured when MARKET_STORE_DRIVER=prisma.',
      });
    }

    const rawSymbolMap = String(env.METARPC_SYMBOL_MAP_JSON ?? '{}').trim();
    if (rawSymbolMap) {
      try {
        const parsed: unknown = JSON.parse(rawSymbolMap);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return helpers.error('any.invalid', {
            message: 'METARPC_SYMBOL_MAP_JSON must be a JSON object mapping canonical symbols to broker symbols.',
          });
        }
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (!k.trim() || typeof v !== 'string' || !v.trim()) {
            return helpers.error('any.invalid', {
              message: 'METARPC_SYMBOL_MAP_JSON entries must have non-empty string keys and values.',
            });
          }
        }
      } catch {
        return helpers.error('any.invalid', {
          message: 'METARPC_SYMBOL_MAP_JSON must be valid JSON.',
        });
      }
    }

    if (
      env.MARKET_DATA_PROVIDER === MarketDataProviderType.METARPC &&
      env.METARPC_ENABLED === true
    ) {
      const missing: string[] = [];
      if (!String(env.MRPC_API_KEY ?? '').trim()) missing.push('MRPC_API_KEY');
      if (!String(env.METARPC_SERVER ?? '').trim()) missing.push('METARPC_SERVER');
      if (!String(env.METARPC_LOGIN ?? '').trim()) missing.push('METARPC_LOGIN');
      if (!String(env.METARPC_INVESTOR_PASSWORD ?? '').trim()) {
        missing.push('METARPC_INVESTOR_PASSWORD');
      }
      if (missing.length > 0) {
        return helpers.error('any.invalid', {
          message: `Missing required MetaRPC configuration when MARKET_DATA_PROVIDER=METARPC and METARPC_ENABLED=true: ${missing.join(', ')}.`,
        });
      }
    }

    return env;
  })
  .messages({
    'any.invalid': '{{#message}}',
  });
