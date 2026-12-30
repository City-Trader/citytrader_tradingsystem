import { AccountType, ErrorCode } from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import { BrokerAccountRecord } from '../accounts/broker-account-repository.interface';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { EmergencyStopService } from './emergency-stop.service';

/**
 * Central non-bypassable safety gate for all trade actions.
 *
 * Rules:
 *  - Emergency runtime stop (EmergencyStopService) immediately blocks ALL actions.
 *  - Real / LIVE / CENT_LIVE accounts are ALWAYS blocked unless ALL of:
 *    GLOBAL_TRADING_ENABLED=true, LIVE_TRADING_ENABLED=true, and account.tradingEnabled=true.
 *  - In Phase 5, live trading remains strictly disabled.
 *  - Simulated MOCK demo accounts are allowed ONLY in non-production when
 *    DEMO_SIMULATED_TRADING_ENABLED=true AND account.demoSimulatedTrading=true.
 */
@Injectable()
export class TradeSafetyService {
  constructor(
    private readonly config: AppConfigService,
    private readonly emergencyStop: EmergencyStopService,
  ) {}

  public async assertCanExecuteAsync(account: BrokerAccountRecord): Promise<void> {
    const emergency = await this.emergencyStop.getAuthoritativeState();
    this.evaluate(account, emergency.active, emergency.reason, emergency.triggeredAt);
  }

  public assertCanExecute(account: BrokerAccountRecord): void {
    const emergency = this.emergencyStop.getState();
    this.evaluate(account, emergency.active, emergency.reason, emergency.triggeredAt);
  }

  private evaluate(
    account: BrokerAccountRecord,
    emergencyActive: boolean,
    emergencyReason: string | null,
    triggeredAt: string | null,
  ): void {
    if (emergencyActive) {
      throw new AppException(
        ErrorCode.TRADING_DISABLED,
        `Emergency execution disable is ACTIVE: ${emergencyReason ?? 'halted by administrator'}.`,
        HttpStatus.SERVICE_UNAVAILABLE,
        { emergencyStopActive: true, triggeredAt },
      );
    }

    const isLiveType =
      account.accountType === AccountType.LIVE || account.accountType === AccountType.CENT_LIVE;

    if (!account.isSimulated || isLiveType) {
      if (
        !this.config.globalTradingEnabled ||
        !this.config.liveTradingEnabled ||
        !account.tradingEnabled
      ) {
        throw new AppException(
          ErrorCode.LIVE_TRADING_BLOCKED,
          'Real/live MT5 trade execution is strictly disabled. GLOBAL_TRADING_ENABLED and LIVE_TRADING_ENABLED must remain false until broker authorization, testing, and explicit production approval.',
          HttpStatus.FORBIDDEN,
          {
            globalTradingEnabled: this.config.globalTradingEnabled,
            liveTradingEnabled: this.config.liveTradingEnabled,
            accountTradingEnabled: account.tradingEnabled,
          },
        );
      }
      return;
    }

    if (!this.config.demoSimulatedTradingEnabled) {
      throw new AppException(
        ErrorCode.TRADING_DISABLED,
        'Simulated demo trading actions are disabled in this environment.',
        HttpStatus.FORBIDDEN,
      );
    }

    if (!account.demoSimulatedTrading) {
      throw new AppException(
        ErrorCode.TRADING_DISABLED,
        'Simulated demo trading is not enabled on this broker account.',
        HttpStatus.FORBIDDEN,
      );
    }
  }
}
