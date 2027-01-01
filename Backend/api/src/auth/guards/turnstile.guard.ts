import { ErrorCode } from '@bui-help/shared-types';
import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Request } from 'express';
import { AppException } from '../../common/exceptions/app.exception';
import { extractTrustedClientIp } from '../../common/throttler/cloudflare-throttler.guard';
import { AppConfigService } from '../../config/app-config.service';

interface TurnstileVerifyResponse {
  success: boolean;
  hostname?: string;
  action?: string;
  'error-codes'?: string[];
}

const MAX_TURNSTILE_TOKEN_LENGTH = 4096;

/**
 * Cloudflare Turnstile bot-protection guard for sensitive public auth endpoints.
 * - Gated by `TURNSTILE_ENABLED` (default `false` until site/secret keys are provisioned).
 * - Fails closed (403 Forbidden) on missing/invalid/expired tokens, missing secret,
 *   hostname mismatch, timeout, or upstream Cloudflare API error.
 * - Reads token from `X-Turnstile-Token` header (preferred so strict ValidationPipe bodies
 *   stay clean) or `body['cf-turnstile-response']`.
 * - Never logs the secret key or raw Turnstile token.
 */
@Injectable()
export class TurnstileGuard implements CanActivate {
  private readonly logger = new Logger(TurnstileGuard.name);

  constructor(private readonly config: AppConfigService) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.config.turnstileEnabled) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const headerToken = request.headers['x-turnstile-token'];
    const bodyToken =
      request.body && typeof request.body === 'object'
        ? (request.body as Record<string, unknown>)['cf-turnstile-response']
        : undefined;
    const rawToken =
      (Array.isArray(headerToken) ? headerToken[0] : headerToken) ?? bodyToken;
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';

    if (!token) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Missing Turnstile verification token.',
        HttpStatus.FORBIDDEN,
      );
    }

    if (token.length > MAX_TURNSTILE_TOKEN_LENGTH) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Invalid Turnstile verification token.',
        HttpStatus.FORBIDDEN,
      );
    }

    const secretKey = this.config.turnstileSecretKey;
    if (!secretKey) {
      this.logger.error('TURNSTILE_ENABLED=true but CLOUDFLARE_TURNSTILE_SECRET_KEY is missing.');
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Turnstile verification is not configured on the server.',
        HttpStatus.FORBIDDEN,
      );
    }

    const formData = new URLSearchParams();
    formData.append('secret', secretKey);
    formData.append('response', token);

    const clientIp = extractTrustedClientIp(request, this.config.cloudflareProxyEnabled);
    if (clientIp) {
      formData.append('remoteip', clientIp);
    }

    try {
      const response = await fetch(this.config.turnstileVerifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formData.toString(),
        signal: AbortSignal.timeout(this.config.turnstileTimeoutMs),
      });

      if (!response.ok) {
        this.logger.warn(
          { status: response.status },
          'Cloudflare Turnstile siteverify returned non-OK status.',
        );
        throw new AppException(
          ErrorCode.FORBIDDEN,
          'Turnstile verification service failed.',
          HttpStatus.FORBIDDEN,
        );
      }

      const result = (await response.json()) as TurnstileVerifyResponse;
      if (!result || result.success !== true) {
        this.logger.debug(
          { errorCodes: result?.['error-codes'] ?? [] },
          'Cloudflare Turnstile token rejected.',
        );
        throw new AppException(
          ErrorCode.FORBIDDEN,
          'Invalid or expired Turnstile token.',
          HttpStatus.FORBIDDEN,
        );
      }

      const allowedHostnames = this.config.turnstileAllowedHostnames;
      if (allowedHostnames.length > 0) {
        const verifiedHost = (result.hostname ?? '').trim().toLowerCase();
        if (!verifiedHost || !allowedHostnames.includes(verifiedHost)) {
          this.logger.warn(
            { hostname: verifiedHost || 'missing' },
            'Cloudflare Turnstile token hostname rejected.',
          );
          throw new AppException(
            ErrorCode.FORBIDDEN,
            'Turnstile token hostname is not permitted.',
            HttpStatus.FORBIDDEN,
          );
        }
      }

      return true;
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.warn(
        { err: error instanceof Error ? error.name : 'unknown' },
        'Cloudflare Turnstile verification request failed.',
      );
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Turnstile verification service failed.',
        HttpStatus.FORBIDDEN,
      );
    }
  }
}
