import { MarketDataProviderType, PositionSide, isAuthorizedGoldSymbol } from '@bui-help/shared-types';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { AccountsService } from '../accounts/accounts.service';
import { BrokerAccountRepository } from '../accounts/broker-account-repository.interface';
import { TradingAccountProvider } from '../broker/interfaces/trading-account-provider.interface';
import { EaBridgeRepository } from '../ea-bridge/ea-bridge-repository.interface';
import { SymbolsService } from '../symbols/symbols.service';
import { PositionsService } from './positions.service';

describe('PositionsService.getExposure (independent hand-calculated fixtures)', () => {
  const user = { userId: 'u-1', roles: ['USER'] } as unknown as AuthenticatedPrincipal;

  const makeService = (params: {
    positions: Array<{
      positionTicket: string;
      symbol: string;
      side: PositionSide;
      volume: string;
      openPrice: string;
      currentPrice: string;
      profit: string;
    }>;
    specs: Record<string, { contractSize: string; quoteCurrency: string }>;
    currency?: string;
    equity?: string;
    margin?: string;
  }) => {
    const accounts = {
      getOwnedRecordOrThrow: async () => ({
        id: 'acc-1',
        accountLogin: 'DEMO-1',
        brokerServerCode: 'MOCK-DEMO-01',
        currency: params.currency ?? 'USD',
        isSimulated: true,
        lastSyncedAt: new Date(),
        lastBalance: '10000.00',
        lastEquity: params.equity ?? '10086.80',
        lastMargin: params.margin ?? '290.80',
        lastFreeMargin: '9796.00',
        credentialRef: 'mock://1',
      }),
    } as unknown as AccountsService;
    const repo = {
      getOpenPositions: async () =>
        params.positions.map((p) => ({
          ...p,
          stopLoss: null,
          takeProfit: null,
          swap: '0.00',
          commission: '0.00',
          magicNumber: null,
          comment: null,
          isOpen: true,
          openedAt: new Date(),
          closedAt: null,
          closePrice: null,
          exitReason: null,
          capturedAt: new Date(),
        })),
    } as unknown as BrokerAccountRepository;
    const provider = {
      isSimulated: true,
      getPendingOrders: async () => [],
    } as unknown as TradingAccountProvider;
    const symbols = {
      getSymbolOrThrow: async (sym: string) => {
        const s = params.specs[sym];
        if (!s) throw new Error(`Missing spec ${sym}`);
        return s;
      },
    } as unknown as SymbolsService;
    return new PositionsService(accounts, repo, provider, symbols);
  };

  it('matches hand-calculated XAUUSD net/hedged volume, avg entry, notional, and margin level', async () => {
    const svc = makeService({
      positions: [
        { positionTicket: '1', symbol: 'XAUUSD', side: PositionSide.BUY, volume: '0.10', openPrice: '3625.00', currentPrice: '3636.00', profit: '110.00' },
        { positionTicket: '2', symbol: 'XAUUSD', side: PositionSide.BUY, volume: '0.20', openPrice: '3640.00', currentPrice: '3636.00', profit: '-80.00' },
        { positionTicket: '3', symbol: 'XAUUSD', side: PositionSide.SELL, volume: '0.10', openPrice: '3642.00', currentPrice: '3636.30', profit: '57.00' },
      ],
      specs: { XAUUSD: { contractSize: '100', quoteCurrency: 'USD' } },
      equity: '10086.80',
      margin: '290.80',
    });

    const exp = await svc.getExposure(user, 'acc-1', 'req-1');
    expect(exp.dataStatus).toBe('COMPLETE');
    expect(exp.totalBuyVolume).toBe('0.30');
    expect(exp.totalSellVolume).toBe('0.10');
    expect(exp.netVolume).toBe('0.20');
    expect(exp.hedgedVolume).toBe('0.10');
    expect(exp.netDirection).toBe('LONG');
    // Hand calc: (0.10*3625 + 0.20*3640) / 0.30 = 1090.5 / 0.30 = 3635.00000
    expect(exp.bySymbol[0].averageBuyEntry).toBe('3635.00000');
    // Hand calc: (0.10+0.20)*100*3636.00 + 0.10*100*3636.30 = 109080.00 + 36363.00 = 145443.00
    expect(exp.grossExposureNotional).toBe('145443.00');
    expect(exp.grossExposureCurrency).toBe('USD');
    // Hand calc: 10086.80 / 290.80 * 100 = 3468.6382... -> 3468.64
    expect(exp.marginLevelPercent).toBe('3468.64');
  });

  it('refuses to sum notional exposure across incompatible currencies (USD + JPY)', async () => {
    const svc = makeService({
      positions: [
        { positionTicket: '1', symbol: 'XAUUSD', side: PositionSide.BUY, volume: '0.10', openPrice: '3625.00', currentPrice: '3636.00', profit: '110.00' },
        { positionTicket: '2', symbol: 'USDJPY', side: PositionSide.BUY, volume: '1.00', openPrice: '150.00', currentPrice: '151.00', profit: '100000.00' },
      ],
      specs: {
        XAUUSD: { contractSize: '100', quoteCurrency: 'USD' },
        USDJPY: { contractSize: '100000', quoteCurrency: 'JPY' },
      },
    });
    const exp = await svc.getExposure(user, 'acc-1', 'req-2');
    expect(exp.dataStatus).toBe('INCOMPLETE');
    expect(exp.grossExposureNotional).toBeNull();
    expect(exp.warnings.some((w) => w.includes('incompatible currencies'))).toBe(true);
  });

  it('marks symbol and account exposure INCOMPLETE when broker symbol spec is missing', async () => {
    const svc = makeService({
      positions: [
        { positionTicket: '1', symbol: 'UNKNOWN', side: PositionSide.BUY, volume: '0.10', openPrice: '100.00', currentPrice: '101.00', profit: '10.00' },
      ],
      specs: {},
    });
    const exp = await svc.getExposure(user, 'acc-1', 'req-3');
    expect(exp.dataStatus).toBe('INCOMPLETE');
    expect(exp.grossExposureNotional).toBeNull();
    expect(exp.bySymbol[0].contractSize).toBeNull();
    expect(exp.bySymbol[0].dataStatus).toBe('INCOMPLETE');
  });

  it('enforces exact per-account XAUUSD broker symbol mappings without loose substring matching', () => {
    expect(isAuthorizedGoldSymbol('XAUUSD', null)).toBe(true);
    expect(isAuthorizedGoldSymbol('xauusd', null)).toBe(true);
    expect(isAuthorizedGoldSymbol('XAUUSDm', null)).toBe(false);
    expect(isAuthorizedGoldSymbol('XAUUSDm', 'XAUUSDm')).toBe(true);
    expect(isAuthorizedGoldSymbol('GOLD', null)).toBe(false);
    expect(isAuthorizedGoldSymbol('GOLD', 'XAUUSDm')).toBe(false);
    expect(isAuthorizedGoldSymbol('GOLD', 'GOLD')).toBe(true);
    expect(isAuthorizedGoldSymbol('GOLD2', 'GOLD')).toBe(false);
    expect(isAuthorizedGoldSymbol('XAUUSDm.pro', 'XAUUSDm')).toBe(false);
    expect(isAuthorizedGoldSymbol('EURUSD', 'XAUUSDm')).toBe(false);
    expect(isAuthorizedGoldSymbol('XAGUSD', 'XAUUSDm')).toBe(false);
  });

  it('aggregates verified EA_BRIDGE XAUUSDm positions, pending orders, and exposure canonically while preserving broker symbol', async () => {
    const accounts = {
      getOwnedRecordOrThrow: async () => ({
        id: 'acc-ea-1',
        accountLogin: '500888999',
        brokerServerCode: 'METAQUOTES-DEMO',
        provider: MarketDataProviderType.EA_BRIDGE,
        currency: 'USD',
        isSimulated: false,
        lastSyncedAt: new Date(),
        lastBalance: '10000.00',
        lastEquity: '10050.00',
        lastMargin: '26.50',
        lastFreeMargin: '10023.50',
        credentialRef: null,
      }),
    } as unknown as AccountsService;
    const repo = {
      getOpenPositions: async () => [
        {
          positionTicket: '1001',
          symbol: 'XAUUSDm',
          side: PositionSide.BUY,
          volume: '0.01',
          openPrice: '2650.00',
          currentPrice: '2655.00',
          stopLoss: '2640.00',
          takeProfit: '2670.00',
          swap: '0.00',
          commission: '0.00',
          profit: '5.00',
          magicNumber: null,
          comment: null,
          isOpen: true,
          openedAt: new Date(),
          closedAt: null,
          closePrice: null,
          exitReason: null,
          capturedAt: new Date(),
        },
        {
          positionTicket: '1002',
          symbol: 'EURUSD',
          side: PositionSide.BUY,
          volume: '0.10',
          openPrice: '1.1000',
          currentPrice: '1.1010',
          stopLoss: null,
          takeProfit: null,
          swap: '0.00',
          commission: '0.00',
          profit: '10.00',
          magicNumber: null,
          comment: null,
          isOpen: true,
          openedAt: new Date(),
          closedAt: null,
          closePrice: null,
          exitReason: null,
          capturedAt: new Date(),
        },
      ],
    } as unknown as BrokerAccountRepository;
    const provider = { isSimulated: false, getPendingOrders: async () => [] } as unknown as TradingAccountProvider;
    const symbols = {
      getSymbolOrThrow: async (sym: string) => {
        if (sym === 'XAUUSD') return { contractSize: '100', quoteCurrency: 'USD' };
        throw new Error(`Missing spec ${sym}`);
      },
    } as unknown as SymbolsService;
    const eaRepo = {
      getConnection: async () => ({
        brokerSymbol: 'XAUUSDm',
        symbolSpec: { contractSize: '100' },
      }),
      getPendingOrders: async () => [
        {
          orderTicket: '2001',
          symbol: 'XAUUSDm',
          orderType: 'BUY_LIMIT',
          volume: '0.01',
          price: '2640.00',
          stopLoss: '2630.00',
          takeProfit: '2660.00',
          comment: null,
          placedAtUtc: new Date().toISOString(),
          expiresAtUtc: null,
          isSimulated: false,
        },
      ],
    } as unknown as EaBridgeRepository;

    const svc = new PositionsService(accounts, repo, provider, symbols, eaRepo);
    const pos = await svc.getPositions(user, 'acc-ea-1', 'c-1', { symbol: 'XAUUSD' });
    expect(pos.positions).toHaveLength(1);
    expect(pos.positions[0].symbol).toBe('XAUUSDm'); // original broker symbol preserved!
    expect(pos.pendingOrders).toHaveLength(1);
    expect(pos.summary.totalFloatingProfit).toBe('5.00');
    expect(pos.dataWarning).toContain('MT5 EA Bridge');

    const exp = await svc.getExposure(user, 'acc-ea-1', 'c-2');
    const goldExp = exp.bySymbol.find((b) => b.symbol === 'XAUUSD');
    expect(goldExp).toBeDefined();
    expect(goldExp?.contractSize).toBe('100');
    expect(goldExp?.grossExposureNotional).toBe('2655.00');
    expect(goldExp?.floatingProfit).toBe('5.00');
    expect(goldExp?.dataStatus).toBe('COMPLETE');
  });
});
