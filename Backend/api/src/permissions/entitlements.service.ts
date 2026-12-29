import { EntitlementsDto, IBVerificationStatus, RoleName } from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';

/**
 * Centralized Membership Entitlement Engine.
 * Clearly distinguishes:
 *  - Membership entitlement (granted by email verification + approved IB status)
 *  - Feature implementation availability (Phase 4-6 features remain false in Phase 3)
 *  - Trade execution (ALWAYS false — IB verification never authorizes MT5 trading)
 */
@Injectable()
export class EntitlementsService {
  public compute(params: {
    emailVerified: boolean;
    ibStatus: IBVerificationStatus | 'NONE';
    roles: readonly RoleName[];
  }): EntitlementsDto {
    const isAdmin =
      params.roles.includes(RoleName.ADMIN) || params.roles.includes(RoleName.SUPER_ADMIN);
    const isIbVerified =
      params.ibStatus === IBVerificationStatus.VERIFIED &&
      params.roles.includes(RoleName.IB_VERIFIED_MEMBER);

    return {
      emailVerified: params.emailVerified,
      ibStatus: params.ibStatus,
      entitlements: {
        basicChartAccess: true,
        memberChartAccess: isAdmin || (params.emailVerified && isIbVerified),
        customSignals: isAdmin || (params.emailVerified && isIbVerified),
        riskCalculator: isAdmin || (params.emailVerified && isIbVerified),
        telegramVip: false,
        tradeExecution: false,
      },
      featureAvailability: {
        marketChartMvp: true,
        ibVerification: true,
        signalEngine: true,
        riskCalculator: true,
        telegramVip: false,
        mt5Trading: false,
      },
      featureStates: {
        marketData: 'MOCK_ONLY',
        keyLevels: 'MOCK_ONLY',
        indicators: 'MOCK_ONLY',
        signalEngine: 'AVAILABLE',
        productionStrategies: 'BLOCKED',
        riskCalculator: 'MOCK_ONLY',
        mt5Trading: 'MOCK_ONLY',
      },
    };
  }
}
