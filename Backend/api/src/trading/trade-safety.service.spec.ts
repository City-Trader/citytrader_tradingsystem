import { AccountType, ErrorCode } from '@bui-help/shared-types';
import { BrokerAccountRecord } from '../accounts/broker-account-repository.interface';
import { AppConfigService } from '../config/app-config.service';
import { EmergencyStopService } from './emergency-stop.service';
import { TradeSafetyService } from './trade-safety.service';

function makeAccount(overrides: Partial<BrokerAccountRecord>): BrokerAccountRecord {
  return {
    id: 'acc-1',
    userId: 'user-1',
    accountType: AccountType.DEMO,
    isSimulated: true,
    tradingEnabled: false,
    demoSimulatedTrading: true,
    ...overrides,
  } as BrokerAccountRecord;
}

function makeEmergency(active = false): EmergencyStopService {
  const state = {
    active,
    reason: active ? 'Emergency halt active' : null,
    triggeredByUserId: active ? 'admin-1' : null,
    triggeredAt: active ? new Date().toISOString() : null,
  };
  return {
    getState: () => state,
    getAuthoritativeState: async () => state,
  } as EmergencyStopService;
}

describe('TradeSafetyService', () => {
  it('blocks LIVE and non-simulated accounts whenever safety switches are disabled', () => {
    const config = {
      globalTradingEnabled: false,
      liveTradingEnabled: false,
      demoSimulatedTradingEnabled: true,
    } as AppConfigService;
    const service = new TradeSafetyService(config, makeEmergency(false));

    expect(() =>
      service.assertCanExecute(makeAccount({ accountType: AccountType.LIVE, isSimulated: false })),
    ).toThrow(expect.objectContaining({ code: ErrorCode.LIVE_TRADING_BLOCKED }));

    expect(() =>
      service.assertCanExecute(
        makeAccount({ accountType: AccountType.CENT_LIVE, isSimulated: false }),
      ),
    ).toThrow(expect.objectContaining({ code: ErrorCode.LIVE_TRADING_BLOCKED }));

    expect(() =>
      service.assertCanExecute(makeAccount({ accountType: AccountType.DEMO, isSimulated: false })),
    ).toThrow(expect.objectContaining({ code: ErrorCode.LIVE_TRADING_BLOCKED }));
  });

  it('blocks ALL execution (including simulated demo) when emergency stop is active', async () => {
    const service = new TradeSafetyService(
      {
        globalTradingEnabled: false,
        liveTradingEnabled: false,
        demoSimulatedTradingEnabled: true,
      } as AppConfigService,
      makeEmergency(true),
    );
    expect(() => service.assertCanExecute(makeAccount({}))).toThrow(
      expect.objectContaining({ code: ErrorCode.TRADING_DISABLED }),
    );
    await expect(service.assertCanExecuteAsync(makeAccount({}))).rejects.toMatchObject({
      code: ErrorCode.TRADING_DISABLED,
    });
  });

  it('blocks simulated demo accounts when environment or account opt-in is disabled', () => {
    const disabledEnv = new TradeSafetyService(
      {
        globalTradingEnabled: false,
        liveTradingEnabled: false,
        demoSimulatedTradingEnabled: false,
      } as AppConfigService,
      makeEmergency(false),
    );
    expect(() => disabledEnv.assertCanExecute(makeAccount({}))).toThrow(
      expect.objectContaining({ code: ErrorCode.TRADING_DISABLED }),
    );

    const enabledEnv = new TradeSafetyService(
      {
        globalTradingEnabled: false,
        liveTradingEnabled: false,
        demoSimulatedTradingEnabled: true,
      } as AppConfigService,
      makeEmergency(false),
    );
    expect(() =>
      enabledEnv.assertCanExecute(makeAccount({ demoSimulatedTrading: false })),
    ).toThrow(expect.objectContaining({ code: ErrorCode.TRADING_DISABLED }));
  });

  it('permits explicitly opted-in simulated MOCK demo account in non-production', () => {
    const service = new TradeSafetyService(
      {
        globalTradingEnabled: false,
        liveTradingEnabled: false,
        demoSimulatedTradingEnabled: true,
      } as AppConfigService,
      makeEmergency(false),
    );
    expect(() => service.assertCanExecute(makeAccount({}))).not.toThrow();
  });
});
