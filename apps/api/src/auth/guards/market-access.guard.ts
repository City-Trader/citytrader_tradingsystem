import {
  ErrorCode,
  IBVerificationStatus,
  MarketAccessPolicy,
  RoleName,
} from '@bui-help/shared-types';
import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { AuthenticatedPrincipal } from '../decorators/auth.decorators';
import { JwtAuthGuard } from './auth.guards';

/**
 * Configurable market REST access policy:
 * - PUBLIC_MOCK: anonymous allowed ONLY when non-production + MOCK provider + MARKET_WS_PUBLIC_MOCK=true.
 * - AUTHENTICATED: valid JWT + active non-revoked session required.
 * - IB_VERIFIED: valid JWT + verified email + active IB_VERIFIED membership (or ADMIN/SUPER_ADMIN).
 */
@Injectable()
export class MarketAccessGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    private readonly jwtAuthGuard: JwtAuthGuard,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.config.marketAccessPolicy;

    if (policy === MarketAccessPolicy.PUBLIC_MOCK && this.config.wsPublicMockAllowed) {
      return true;
    }

    const ok = await this.jwtAuthGuard.canActivate(context);
    if (!ok) {
      return false;
    }

    if (policy === MarketAccessPolicy.IB_VERIFIED) {
      const req = context.switchToHttp().getRequest<{ user?: AuthenticatedPrincipal }>();
      const user = req.user;
      if (!user) {
        throw new AppException(ErrorCode.UNAUTHORIZED, 'Authentication required.', HttpStatus.UNAUTHORIZED);
      }
      const isAdmin =
        user.roles.includes(RoleName.ADMIN) || user.roles.includes(RoleName.SUPER_ADMIN);
      if (!isAdmin) {
        if (!user.emailVerified) {
          throw new AppException(
            ErrorCode.EMAIL_VERIFICATION_REQUIRED,
            'Verify your email address to access market data.',
            HttpStatus.FORBIDDEN,
          );
        }
        if (
          user.ibStatus !== IBVerificationStatus.VERIFIED ||
          !user.roles.includes(RoleName.IB_VERIFIED_MEMBER)
        ) {
          throw new AppException(
            ErrorCode.IB_VERIFICATION_REQUIRED,
            'Verified IB membership is required to access this market data feed.',
            HttpStatus.FORBIDDEN,
          );
        }
      }
    }

    return true;
  }
}
