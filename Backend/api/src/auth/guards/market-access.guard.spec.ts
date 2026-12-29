import {
  ErrorCode,
  IBVerificationStatus,
  MarketAccessPolicy,
  RoleName,
} from '@bui-help/shared-types';
import { ExecutionContext } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { LirunexIBVerificationProvider } from '../../broker/providers/ib-verification.providers';
import { AuthenticatedPrincipal } from '../decorators/auth.decorators';
import { JwtAuthGuard } from './auth.guards';
import { MarketAccessGuard } from './market-access.guard';

function makeContext(user?: Partial<AuthenticatedPrincipal>): ExecutionContext {
  const req = { user };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('MarketAccessGuard & LirunexIBVerificationProvider', () => {
  it('allows anonymous only in non-prod PUBLIC_MOCK policy', async () => {
    const config = {
      marketAccessPolicy: MarketAccessPolicy.PUBLIC_MOCK,
      wsPublicMockAllowed: true,
    } as AppConfigService;
    const jwtGuard = { canActivate: jest.fn() } as unknown as JwtAuthGuard;
    const guard = new MarketAccessGuard(config, jwtGuard);

    await expect(guard.canActivate(makeContext())).resolves.toBe(true);
    expect(jwtGuard.canActivate).not.toHaveBeenCalled();
  });

  it('enforces email verification and IB_VERIFIED status under IB_VERIFIED policy', async () => {
    const config = {
      marketAccessPolicy: MarketAccessPolicy.IB_VERIFIED,
      wsPublicMockAllowed: false,
    } as AppConfigService;
    const jwtGuard = { canActivate: jest.fn().mockResolvedValue(true) } as unknown as JwtAuthGuard;
    const guard = new MarketAccessGuard(config, jwtGuard);

    await expect(
      guard.canActivate(
        makeContext({
          emailVerified: false,
          roles: [RoleName.USER],
          ibStatus: 'NONE',
        }),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.EMAIL_VERIFICATION_REQUIRED });

    await expect(
      guard.canActivate(
        makeContext({
          emailVerified: true,
          roles: [RoleName.USER],
          ibStatus: IBVerificationStatus.PENDING,
        }),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.IB_VERIFICATION_REQUIRED });

    await expect(
      guard.canActivate(
        makeContext({
          emailVerified: true,
          roles: [RoleName.USER, RoleName.IB_VERIFIED_MEMBER],
          ibStatus: IBVerificationStatus.VERIFIED,
        }),
      ),
    ).resolves.toBe(true);

    // Admin bypasses IB check without needing IB_VERIFIED_MEMBER role
    await expect(
      guard.canActivate(
        makeContext({
          emailVerified: true,
          roles: [RoleName.ADMIN],
          ibStatus: 'NONE',
        }),
      ),
    ).resolves.toBe(true);
  });

  it('returns PROVIDER_NOT_CONFIGURED from LirunexIBVerificationProvider without inventing endpoints', async () => {
    const provider = new LirunexIBVerificationProvider();
    expect(provider.isApiAvailable).toBe(false);
    await expect(
      provider.verifyMembership({
        mt5AccountId: '569324144',
        brokerServerName: 'Lirunex-Demo',
        email: 'trader@example.com',
      }),
    ).rejects.toBeInstanceOf(AppException);
    await expect(
      provider.verifyMembership({
        mt5AccountId: '569324144',
        brokerServerName: 'Lirunex-Demo',
        email: 'trader@example.com',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.PROVIDER_NOT_CONFIGURED });
  });
});
