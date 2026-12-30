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

describe('MarketAccessGuard (no IB gate) & LirunexIBVerificationProvider', () => {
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

  it('requires verified email under legacy IB_VERIFIED alias without requiring IB verification', async () => {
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

    // Verified standard USER passes with NO IB verification required!
    await expect(
      guard.canActivate(
        makeContext({
          emailVerified: true,
          roles: [RoleName.USER],
          ibStatus: IBVerificationStatus.PENDING,
        }),
      ),
    ).resolves.toBe(true);

    // Admin passes without IB role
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
