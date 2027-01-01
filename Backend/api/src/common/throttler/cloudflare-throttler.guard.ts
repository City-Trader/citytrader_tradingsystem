import { Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import type { Request } from 'express';
import { isIP } from 'net';
import { AppConfigService } from '../../config/app-config.service';

/**
 * Extracts the trusted client IP address for rate limiting, Turnstile remoteip, and audit logs.
 *
 * Security invariant:
 * - Only trusts `CF-Connecting-IP` when `CLOUDFLARE_PROXY_ENABLED=true` (i.e. when origin ports
 *   80/443 are firewalled exclusively to Cloudflare IP ranges and/or Nginx `set_real_ip_from`).
 * - Always validates the header value with `net.isIP()` so malformed or spoofed strings are ignored.
 * - Falls back to Express `req.ip` (which obeys explicit `TRUST_PROXY`) or socket remoteAddress.
 */
export function extractTrustedClientIp(
  req: Pick<Request, 'headers' | 'ip' | 'socket'>,
  trustCloudflare: boolean,
): string | null {
  if (trustCloudflare) {
    const rawCf = req.headers['cf-connecting-ip'];
    const candidate = (Array.isArray(rawCf) ? rawCf[0] : rawCf)?.trim();
    if (candidate && isIP(candidate) !== 0) {
      return candidate;
    }
  }

  const reqIp = typeof req.ip === 'string' ? req.ip.trim() : '';
  if (reqIp && isIP(reqIp.replace(/^::ffff:/i, '')) !== 0) {
    return reqIp;
  }

  const remote = typeof req.socket?.remoteAddress === 'string' ? req.socket.remoteAddress.trim() : '';
  return remote || null;
}

/**
 * Global NestJS ThrottlerGuard that tracks requests by real client IP behind Cloudflare
 * (when `CLOUDFLARE_PROXY_ENABLED=true`) without trusting spoofable headers on direct origins.
 */
@Injectable()
export class CloudflareAwareThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    private readonly appConfig: AppConfigService,
  ) {
    super(options, storageService, reflector);
  }

  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const expressReq = req as unknown as Pick<Request, 'headers' | 'ip' | 'socket'>;
    return extractTrustedClientIp(expressReq, this.appConfig.cloudflareProxyEnabled) ?? 'unknown';
  }
}
