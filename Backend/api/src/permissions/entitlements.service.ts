import { EntitlementsDto, IBVerificationStatus, RoleName } from '@bui-help/shared-types';
import { Injectable, Optional } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

/**
 * Centralized Membership Entitlement Engine (City Trader).
 * Product requirement update: IB Verification is NO LONGER required.
 *  - Verified-email USER: real-time charts, key levels, indicators, risk calculator,
 *    economic calendar, news alerts, journal, analytics, and account sync.
 *  - VIP_MEMBER (broker/IB independent): additionally grants premium custom signals
 *    and VIP Telegram channel/group eligibility.
 *  - Historical IB_VERIFIED_MEMBER role is NOT auto-promoted to VIP_MEMBER.
 *  - tradeExecution is ALWAYS false.
 */
@Injectable()
export class EntitlementsService {
  constructor(@Optional() private readonly config?: AppConfigService) {}

  public compute(params: {
    emailVerified: boolean;
    /** @deprecated Retained for historical API compatibility; no longer gates access. */
    ibStatus: IBVerificationStatus | 'NONE';
    roles: readonly RoleName[];
    telegramVipActive?: boolean;
  }): EntitlementsDto {
    const isAdmin =
      params.roles.includes(RoleName.ADMIN) || params.roles.includes(RoleName.SUPER_ADMIN);
    const isVip = params.roles.includes(RoleName.VIP_MEMBER);

    const calProvider = this.config?.economicCalendarProvider ?? 'MOCK';
    const teConfigured = Boolean(this.config?.tradingEconomicsApiKey);
    const tgEnabled = Boolean(this.config?.telegramEnabled);
    const tgMode = this.config?.telegramDeliveryMode ?? 'MOCK';
    const tgRealConfigured =
      tgEnabled && tgMode !== 'MOCK' && Boolean(this.config?.telegramBotToken);

    const economicCalendarState =
      calProvider === 'MOCK'
        ? 'MOCK_ONLY'
        : calProvider === 'MANUAL_IMPORT'
          ? 'AVAILABLE'
          : teConfigured
            ? 'CONFIGURED'
            : 'UNAVAILABLE';

    const telegramBotState = tgRealConfigured
      ? 'CONFIGURED'
      : tgMode === 'MOCK'
        ? 'MOCK_ONLY'
        : 'UNAVAILABLE';

    return {
      emailVerified: params.emailVerified,
      ibStatus: params.ibStatus,
      vipMember: isVip || isAdmin,
      entitlements: {
        basicChartAccess: true,
        memberChartAccess: isAdmin || params.emailVerified,
        customSignals: isAdmin || (params.emailVerified && isVip),
        riskCalculator: isAdmin || params.emailVerified,
        telegramVip: isAdmin || (params.emailVerified && (isVip || Boolean(params.telegramVipActive))),
        tradeExecution: false,
      },
      featureAvailability: {
        marketChartMvp: true,
        ibVerification: true,
        signalEngine: true,
        riskCalculator: true,
        economicCalendar: true,
        newsAlerts: true,
        notifications: true,
        telegramBot: true,
        vipMembership: true,
        tradingJournal: true,
        tradingAnalytics: true,
        brokerHistoryImport: false,
        telegramVip: tgRealConfigured,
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
        economicCalendar: economicCalendarState,
        newsAlerts: economicCalendarState === 'MOCK_ONLY' ? 'MOCK_ONLY' : 'AVAILABLE',
        notifications: 'AVAILABLE',
        telegramBot: telegramBotState,
        vipMembership: 'AVAILABLE',
        tradingJournal: 'AVAILABLE',
        tradingAnalytics: 'AVAILABLE',
        brokerHistoryImport: 'UNAVAILABLE',
      },
    };
  }
}
