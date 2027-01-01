import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import {
  CloudflareAwareThrottlerGuard,
  extractTrustedClientIp,
} from '../../common/throttler/cloudflare-throttler.guard';
import { AppConfigService } from '../../config/app-config.service';
import { TurnstileGuard } from './turnstile.guard';

function makeConfig(overrides: Record<string, unknown> = {}): AppConfigService {
  return new AppConfigService(
    new ConfigService({
      NODE_ENV: 'test',
      CLOUDFLARE_PROXY_ENABLED: false,
      TURNSTILE_ENABLED: true,
      CLOUDFLARE_TURNSTILE_SECRET_KEY: 'test-turnstile-secret-key-123456',
      TURNSTILE_VERIFY_URL: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      TURNSTILE_TIMEOUT_MS: 5000,
      TURNSTILE_ALLOWED_HOSTNAMES: '',
      ...overrides,
    }),
  );
}

function makeCtx(req: {
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
  ip?: string;
  socket?: { remoteAddress?: string };
}): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: req.headers ?? {},
        body: req.body ?? {},
        ip: req.ip ?? '203.0.113.10',
        socket: req.socket ?? { remoteAddress: '203.0.113.10' },
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('TurnstileGuard & Cloudflare IP tracking', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('extracts CF-Connecting-IP only when CLOUDFLARE_PROXY_ENABLED=true and IP is valid', () => {
    const req = {
      headers: { 'cf-connecting-ip': '198.51.100.42' },
      ip: '172.64.0.1',
      socket: { remoteAddress: '172.64.0.1' },
    };

    expect(extractTrustedClientIp(req as never, false)).toBe('172.64.0.1');
    expect(extractTrustedClientIp(req as never, true)).toBe('198.51.100.42');

    const badHeaderReq = {
      headers: { 'cf-connecting-ip': 'not-an-ip; drop table' },
      ip: '172.64.0.2',
      socket: { remoteAddress: '172.64.0.2' },
    };
    expect(extractTrustedClientIp(badHeaderReq as never, true)).toBe('172.64.0.2');
  });

  it('CloudflareAwareThrottlerGuard tracks by trusted client IP', async () => {
    const guard = new CloudflareAwareThrottlerGuard(
      { throttlers: [{ name: 'default', ttl: 60000, limit: 60 }] } as never,
      { increment: jest.fn() } as never,
      new Reflector(),
      makeConfig({ CLOUDFLARE_PROXY_ENABLED: true }),
    );
    const tracker = await (
      guard as unknown as { getTracker: (r: Record<string, unknown>) => Promise<string> }
    ).getTracker({
      headers: { 'cf-connecting-ip': '2001:db8::10' },
      ip: '104.16.0.1',
      socket: { remoteAddress: '104.16.0.1' },
    });
    expect(tracker).toBe('2001:db8::10');
  });

  it('allows requests through when TURNSTILE_ENABLED=false', async () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;

    const guard = new TurnstileGuard(makeConfig({ TURNSTILE_ENABLED: false }));
    await expect(guard.canActivate(makeCtx({}))).resolves.toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects missing token and missing secret key with 403', async () => {
    const guard = new TurnstileGuard(makeConfig());
    await expect(guard.canActivate(makeCtx({}))).rejects.toThrow(/Missing Turnstile/i);

    const noSecretGuard = new TurnstileGuard(makeConfig({ CLOUDFLARE_TURNSTILE_SECRET_KEY: '' }));
    await expect(
      noSecretGuard.canActivate(makeCtx({ headers: { 'x-turnstile-token': 'tok-123' } })),
    ).rejects.toThrow(/not configured/i);
  });

  it('verifies header token, passes trusted CF-Connecting-IP remoteip, and enforces hostname allowlist', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, hostname: 'citytrader-tradingsystem.vercel.app' }),
    }) as unknown as typeof fetch;

    const guard = new TurnstileGuard(
      makeConfig({
        CLOUDFLARE_PROXY_ENABLED: true,
        TURNSTILE_ALLOWED_HOSTNAMES: 'citytrader-tradingsystem.vercel.app',
      }),
    );

    await expect(
      guard.canActivate(
        makeCtx({
          headers: {
            'x-turnstile-token': 'valid-header-token',
            'cf-connecting-ip': '198.51.100.77',
          },
        }),
      ),
    ).resolves.toBe(true);

    const callArgs = (global.fetch as jest.Mock).mock.calls[0];
    expect(callArgs[0]).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(String(callArgs[1].body)).toContain('remoteip=198.51.100.77');

    // Hostname mismatch rejected
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, hostname: 'evil.example.com' }),
    }) as unknown as typeof fetch;

    await expect(
      guard.canActivate(makeCtx({ body: { 'cf-turnstile-response': 'valid-body-token' } })),
    ).rejects.toThrow(/hostname/i);
  });

  it('fails closed on invalid token, non-OK HTTP response, and network failure', async () => {
    const guard = new TurnstileGuard(makeConfig());

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: false, 'error-codes': ['timeout-or-duplicate'] }),
    }) as unknown as typeof fetch;
    await expect(
      guard.canActivate(makeCtx({ headers: { 'x-turnstile-token': 'expired-tok' } })),
    ).rejects.toThrow(/Invalid or expired/i);

    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503 }) as unknown as typeof fetch;
    await expect(
      guard.canActivate(makeCtx({ headers: { 'x-turnstile-token': 'tok' } })),
    ).rejects.toThrow(/service failed/i);

    global.fetch = jest.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
    await expect(
      guard.canActivate(makeCtx({ headers: { 'x-turnstile-token': 'tok' } })),
    ).rejects.toThrow(/service failed/i);
  });
});
