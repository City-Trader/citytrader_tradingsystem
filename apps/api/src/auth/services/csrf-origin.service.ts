import { ErrorCode } from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { CorsMatcher, createCorsMatcher } from '../../config/cors.util';

/**
 * Origin/Referer CSRF defense for cookie-authenticated state-changing endpoints
 * (/auth/refresh, /auth/logout, /auth/logout-all).
 */
@Injectable()
export class CsrfOriginService {
  private readonly matcher: CorsMatcher;

  constructor(config: AppConfigService) {
    this.matcher = createCorsMatcher({
      allowedOrigins: config.corsOrigins,
      previewOriginRegex: config.corsPreviewOriginRegex,
      isProduction: config.isProduction,
    });
  }

  public assertTrustedOrigin(req: Request): void {
    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim() !== '') {
      if (!this.matcher.isAllowed(originHeader)) {
        throw new AppException(
          ErrorCode.CSRF_ORIGIN_REJECTED,
          'Request origin is not permitted for cookie-authenticated operations.',
          HttpStatus.FORBIDDEN,
        );
      }
      return;
    }

    const refererHeader = req.headers.referer;
    if (typeof refererHeader === 'string' && refererHeader.trim() !== '') {
      let refererOrigin: string | null = null;
      try {
        refererOrigin = new URL(refererHeader).origin;
      } catch {
        refererOrigin = null;
      }
      if (!refererOrigin || !this.matcher.isAllowed(refererOrigin)) {
        throw new AppException(
          ErrorCode.CSRF_ORIGIN_REJECTED,
          'Request referer is not permitted for cookie-authenticated operations.',
          HttpStatus.FORBIDDEN,
        );
      }
    }
  }
}
