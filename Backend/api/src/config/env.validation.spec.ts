import { envValidationSchema } from './env.validation';
import { createSwaggerAuthMiddleware, parseTrustProxy } from './swagger-auth.util';

describe('envValidationSchema production guardrails', () => {
  const validProdEnv = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://user:pass@postgres:5432/buihelp',
    REDIS_URL: 'redis://redis:6379',
    MARKET_STORE_DRIVER: 'prisma',
    CACHE_DRIVER: 'redis',
    MARKET_WS_PUBLIC_MOCK: false,
    MARKET_ACCESS_POLICY: 'AUTHENTICATED',
    EMAIL_PROVIDER: 'SMTP',
    SMTP_HOST: 'smtp.example.com',
    IB_VERIFICATION_PROVIDER: 'MANUAL',
    REFRESH_COOKIE_SECURE: true,
    CORS_ORIGINS: 'https://app.buihelp.example',
    JWT_ACCESS_SECRET: 'a-very-strong-random-production-access-secret-64-chars-minimum!',
    JWT_REFRESH_SECRET: 'another-strong-random-production-refresh-secret-64-chars-value!',
  };

  it('rejects insecure Phase 3 settings in production', () => {
    expect(
      envValidationSchema.validate({ ...validProdEnv, EMAIL_PROVIDER: 'DEV' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validProdEnv, EMAIL_PROVIDER: 'TEST' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validProdEnv, IB_VERIFICATION_PROVIDER: 'MOCK' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY: true,
      }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        DEMO_SIMULATED_TRADING_ENABLED: true,
      }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        CREDENTIAL_ENCRYPTION_KEY: 'short-key',
      }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validProdEnv, MARKET_ACCESS_POLICY: 'PUBLIC_MOCK' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        JWT_REFRESH_SECRET: validProdEnv.JWT_ACCESS_SECRET,
      }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        REFRESH_COOKIE_SAME_SITE: 'none',
        REFRESH_COOKIE_SECURE: false,
      }).error,
    ).toBeDefined();
  });

  it('accepts hardened production configuration', () => {
    const { error } = envValidationSchema.validate(validProdEnv);
    expect(error).toBeUndefined();
  });

  it('rejects memory persistence or cache drivers in production', () => {
    expect(
      envValidationSchema.validate({ ...validProdEnv, MARKET_STORE_DRIVER: 'memory' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validProdEnv, CACHE_DRIVER: 'memory' }).error,
    ).toBeDefined();
  });

  it('rejects anonymous mock WebSocket in production', () => {
    expect(
      envValidationSchema.validate({ ...validProdEnv, MARKET_WS_PUBLIC_MOCK: true }).error,
    ).toBeDefined();
  });

  it('rejects wildcard CORS and weak JWT secrets in production', () => {
    expect(
      envValidationSchema.validate({ ...validProdEnv, CORS_ORIGINS: '*' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        CORS_PREVIEW_ORIGIN_REGEX: 'vercel\\.app',
      }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        CORS_PREVIEW_ORIGIN_REGEX: '^https://bui-help-frontend(-[a-z0-9-]+)?\\.vercel\\.app$',
      }).error,
    ).toBeUndefined();
    expect(
      envValidationSchema.validate({ ...validProdEnv, JWT_ACCESS_SECRET: 'short-secret' }).error,
    ).toBeDefined();
  });

  it('requires explicit confirmation phrase to enable live trading', () => {
    expect(
      envValidationSchema.validate({ ...validProdEnv, LIVE_TRADING_ENABLED: true }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        LIVE_TRADING_ENABLED: true,
        LIVE_TRADING_ACK: 'I_APPROVE_LIVE_TRADING_IN_PRODUCTION',
      }).error,
    ).toBeUndefined();
  });

  it('enforces safe MetaRPC defaults and rejects missing credentials or unsafe flags', () => {
    const defaults = envValidationSchema.validate({});
    expect(defaults.error).toBeUndefined();
    expect(defaults.value.MARKET_DATA_PROVIDER).toBe('MOCK');
    expect(defaults.value.METARPC_ENABLED).toBe(false);
    expect(defaults.value.METARPC_ALLOW_TERMINAL_CREATION).toBe(false);
    expect(defaults.value.METARPC_DEMO_ONLY).toBe(true);
    expect(defaults.value.METARPC_READ_ONLY).toBe(true);

    expect(
      envValidationSchema.validate({ ...validProdEnv, METARPC_DEMO_ONLY: false }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validProdEnv, METARPC_READ_ONLY: false }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validProdEnv, METARPC_TERMINAL_EXPIRATION_MIN: 0 }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validProdEnv, METARPC_SYMBOL_MAP_JSON: 'not-json' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validProdEnv, METARPC_SYMBOL_MAP_JSON: '["XAUUSD"]' })
        .error,
    ).toBeDefined();

    // Enabled METARPC with missing credentials must fail validation.
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        MARKET_DATA_PROVIDER: 'METARPC',
        METARPC_ENABLED: true,
      }).error,
    ).toBeDefined();

    // Enabled METARPC with complete demo credentials passes validation.
    expect(
      envValidationSchema.validate({
        ...validProdEnv,
        MARKET_DATA_PROVIDER: 'METARPC',
        METARPC_ENABLED: true,
        MRPC_API_KEY: 'test-mrpc-api-key',
        METARPC_SERVER: 'Demo-Server-01',
        METARPC_LOGIN: '12345678',
        METARPC_INVESTOR_PASSWORD: 'investor-only-password',
        METARPC_SYMBOL_MAP_JSON: '{"XAUUSD":"XAUUSDm"}',
      }).error,
    ).toBeUndefined();
  });

  it('enforces Phase 7E staging hardening, trust proxy, Swagger token, and dev seed guardrails', () => {
    const validStagingEnv = {
      ...validProdEnv,
      NODE_ENV: 'staging',
      SWAGGER_ENABLED: true,
      SWAGGER_PROTECT_TOKEN: 'staging-swagger-token-2026-secure',
      TRUST_PROXY: '1',
      HTTP_JSON_LIMIT: '1mb',
      SEED_DEV_ACCOUNTS: false,
      DEMO_SIMULATED_TRADING_ENABLED: false,
      CREDENTIAL_ENCRYPTION_KEY: 'staging-aes-256-gcm-encryption-key-32plus-chars!',
    };

    expect(envValidationSchema.validate(validStagingEnv).error).toBeUndefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, TRUST_PROXY: 'loopback' }).error,
    ).toBeUndefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, TRUST_PROXY: 'true' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, TRUST_PROXY: '*' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, SWAGGER_PROTECT_TOKEN: 'too-short' })
        .error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, HTTP_JSON_LIMIT: 'unlimited' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, SEED_DEV_ACCOUNTS: true }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, MARKET_STORE_DRIVER: 'memory' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, CACHE_DRIVER: 'memory' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, MARKET_WS_PUBLIC_MOCK: true }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, EMAIL_PROVIDER: 'DEV' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, CORS_ORIGINS: '*' }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, CREDENTIAL_ENCRYPTION_KEY: 'short' })
        .error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({ ...validStagingEnv, JWT_ACCESS_SECRET: 'short-secret' })
        .error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        ...validStagingEnv,
        JWT_REFRESH_SECRET: validStagingEnv.JWT_ACCESS_SECRET,
      }).error,
    ).toBeDefined();

    // Production also rejects SEED_DEV_ACCOUNTS=true.
    expect(
      envValidationSchema.validate({ ...validProdEnv, SEED_DEV_ACCOUNTS: true }).error,
    ).toBeDefined();

    // Development requires DEV_SEED_PASSWORD (>= 12 chars) when SEED_DEV_ACCOUNTS=true.
    expect(
      envValidationSchema.validate({ NODE_ENV: 'development', SEED_DEV_ACCOUNTS: true }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        NODE_ENV: 'development',
        SEED_DEV_ACCOUNTS: true,
        DEV_SEED_PASSWORD: 'short',
      }).error,
    ).toBeDefined();
    expect(
      envValidationSchema.validate({
        NODE_ENV: 'development',
        SEED_DEV_ACCOUNTS: true,
        DEV_SEED_PASSWORD: 'StrongLocalDevPassword!2026',
      }).error,
    ).toBeUndefined();
  });

  it('parses explicit trust proxy settings and enforces constant-time Swagger token protection', () => {
    expect(parseTrustProxy('')).toBeNull();
    expect(parseTrustProxy('false')).toBeNull();
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy('10.0.0.1, 172.16.0.0/12')).toEqual(['10.0.0.1', '172.16.0.0/12']);

    const mw = createSwaggerAuthMiddleware('secret-swagger-token-123456');
    const makeRes = () => {
      const state = { status: 200, body: null as unknown };
      const res = {
        status(code: number) {
          state.status = code;
          return res;
        },
        json(payload: unknown) {
          state.body = payload;
          return res;
        },
      };
      return { res, state };
    };

    // Missing token -> 401
    {
      const { res, state } = makeRes();
      const next = jest.fn();
      mw({ headers: {} } as never, res as never, next);
      expect(state.status).toBe(401);
      expect(next).not.toHaveBeenCalled();
    }
    // Wrong token -> 401
    {
      const { res, state } = makeRes();
      const next = jest.fn();
      mw(
        { headers: { authorization: 'Bearer wrong-token-1234567890123' } } as never,
        res as never,
        next,
      );
      expect(state.status).toBe(401);
      expect(next).not.toHaveBeenCalled();
    }
    // Length mismatch -> 401
    {
      const { res, state } = makeRes();
      const next = jest.fn();
      mw({ headers: { 'x-swagger-token': 'short' } } as never, res as never, next);
      expect(state.status).toBe(401);
      expect(next).not.toHaveBeenCalled();
    }
    // Valid Bearer -> next()
    {
      const { res, state } = makeRes();
      const next = jest.fn();
      mw(
        { headers: { authorization: 'Bearer secret-swagger-token-123456' } } as never,
        res as never,
        next,
      );
      expect(state.status).toBe(200);
      expect(next).toHaveBeenCalledTimes(1);
    }
    // Valid X-Swagger-Token -> next()
    {
      const { res, state } = makeRes();
      const next = jest.fn();
      mw(
        { headers: { 'x-swagger-token': 'secret-swagger-token-123456' } } as never,
        res as never,
        next,
      );
      expect(state.status).toBe(200);
      expect(next).toHaveBeenCalledTimes(1);
    }
  });
});
