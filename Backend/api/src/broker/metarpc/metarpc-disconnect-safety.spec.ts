import { ConnectionState, MarketDataProviderType } from '@bui-help/shared-types';
import { ConfigService } from '@nestjs/config';
import { MemoryBusService } from '../../redis/memory-bus.service';
import { MetaRpcReadOnlyClient } from './metarpc-client.interface';
import { MetaRpcTerminalLockService } from './metarpc-terminal-lock.service';
import { MetaRpcMarketDataProvider } from '../providers/metarpc-market-data.provider';

function buildClientMock(overrides: Partial<MetaRpcReadOnlyClient> = {}): jest.Mocked<MetaRpcReadOnlyClient> {
  return {
    adapterKind: 'OFFICIAL_REST_API',
    connect: jest.fn().mockResolvedValue(true),
    disconnect: jest.fn().mockResolvedValue(undefined),
    closeChannelOnly: jest.fn(),
    attachExistingTerminal: jest.fn().mockResolvedValue({
      connectState: {
        state: 'Connected',
        isConnected: true,
        isAlive: true,
        apiIsAlive: true,
        server: 'MetaQuotes-Demo',
        account: 500123456,
        sessionChangedDuringCall: false,
      },
      health: {
        isAlive: true,
        hasAuthorizationError: false,
        apiIsAlive: true,
        terminalConnected: true,
      },
      account: {
        login: 500123456,
        server: 'MetaQuotes-Demo',
        currency: 'USD',
        balance: 10000,
        equity: 10000,
        margin: 0,
        freeMargin: 10000,
        marginLevel: 0,
        leverage: 100,
        tradeMode: 'DEMO',
        tradeModeCode: 0,
        serverTime: Math.floor(Date.now() / 1000),
      },
    }),
    getConnectState: jest.fn(),
    checkConnect: jest.fn(),
    getAccountSummary: jest.fn(),
    getSymbolParamsMany: jest.fn().mockResolvedValue([]),
    getSymbolParams: jest.fn().mockResolvedValue(null),
    selectSymbol: jest.fn().mockResolvedValue(true),
    isSymbolSynchronized: jest.fn().mockResolvedValue(true),
    getLatestTick: jest.fn().mockResolvedValue(null),
    getBars: jest.fn().mockResolvedValue([]),
    getOpenedOrders: jest.fn().mockResolvedValue({ positions: [], orders: [] }),
    getPositionsHistory: jest.fn().mockResolvedValue([]),
    getOrderHistory: jest.fn().mockResolvedValue({ deals: [] }),
    subscribeTicks: jest.fn().mockReturnValue({ cancel: jest.fn() }),
    ...overrides,
  } as unknown as jest.Mocked<MetaRpcReadOnlyClient>;
}

describe('MetaRpcMarketDataProvider ownership-aware disconnect', () => {
  it('never calls GET /Disconnect for a preconfigured shared METARPC_TERMINAL_ID on shutdown or repeated disconnect', async () => {
    const client = buildClientMock();
    const lockService = new MetaRpcTerminalLockService(new MemoryBusService());
    const config = {
      metarpcConfigured: true,
      metarpcEnabled: true,
      metarpcServer: 'MetaQuotes-Demo',
      marketBrokerServer: 'MOCK-DEMO-01',
      metarpcLogin: '500123456',
      metarpcInvestorPassword: 'investor-secret',
      mrpcApiKey: 'api-key-secret',
      metarpcTerminalId: '5cdfe0bd-f736-2fc9-8951-3d2203b5ebfc',
      metarpcAllowTerminalCreation: false,
      metarpcDeleteOnDisconnect: false,
      metarpcDemoOnly: true,
      metarpcReadOnly: true,
      metarpcLockTtlSec: 30,
      metarpcLockRenewMs: 60000,
      metarpcSymbolCacheTtlSec: 600,
      metarpcCallTimeoutMs: 5000,
      metarpcHost: 'mt5.mrpc.pro',
      metarpcPort: 443,
      metarpcTerminalExpirationMin: 60,
      metarpcSymbolMap: {},
      enabledSymbols: ['XAUUSD'],
    } as never;

    const provider = new MetaRpcMarketDataProvider(config, client, lockService);
    await provider.connect();
    expect(provider.getHealth().connected).toBe(true);

    await provider.disconnect();
    await provider.disconnect(); // idempotent

    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.closeChannelOnly).toHaveBeenCalledTimes(1);
    expect(provider.getHealth().connected).toBe(false);
    expect(provider.getHealth().connectionState).toBe(ConnectionState.DISCONNECTED);
  });

  it('never calls GET /Disconnect when attachExistingTerminal fails for a preconfigured terminal', async () => {
    const client = buildClientMock({
      attachExistingTerminal: jest.fn().mockRejectedValue(new Error('Terminal is not running on this pod')),
    });
    const lockService = new MetaRpcTerminalLockService(new MemoryBusService());
    const config = {
      metarpcConfigured: true,
      metarpcEnabled: true,
      metarpcServer: 'MetaQuotes-Demo',
      marketBrokerServer: 'MOCK-DEMO-01',
      metarpcLogin: '500123456',
      metarpcInvestorPassword: 'investor-secret',
      mrpcApiKey: 'api-key-secret',
      metarpcTerminalId: '5cdfe0bd-f736-2fc9-8951-3d2203b5ebfc',
      metarpcAllowTerminalCreation: false,
      metarpcDeleteOnDisconnect: false,
      metarpcDemoOnly: true,
      metarpcReadOnly: true,
      metarpcLockTtlSec: 30,
      metarpcLockRenewMs: 60000,
      metarpcSymbolCacheTtlSec: 600,
      metarpcCallTimeoutMs: 5000,
      metarpcHost: 'mt5.mrpc.pro',
      metarpcPort: 443,
      metarpcTerminalExpirationMin: 60,
      metarpcSymbolMap: {},
      enabledSymbols: ['XAUUSD'],
    } as never;

    const provider = new MetaRpcMarketDataProvider(config, client, lockService);
    await expect(provider.connect()).rejects.toThrow();
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.closeChannelOnly).toHaveBeenCalledTimes(1);
  });

  it('disconnects an app-owned terminal created via ConnectEx when shutting down', async () => {
    const client = buildClientMock({
      getAccountSummary: jest.fn().mockResolvedValue({
        login: 500123456,
        server: 'MetaQuotes-Demo',
        currency: 'USD',
        balance: 10000,
        equity: 10000,
        margin: 0,
        freeMargin: 10000,
        marginLevel: 0,
        leverage: 100,
        tradeMode: 'DEMO',
        tradeModeCode: 0,
        serverTime: Math.floor(Date.now() / 1000),
      }),
    });
    const lockService = new MetaRpcTerminalLockService(new MemoryBusService());
    const config = {
      metarpcConfigured: true,
      metarpcEnabled: true,
      metarpcServer: 'MetaQuotes-Demo',
      marketBrokerServer: 'MOCK-DEMO-01',
      metarpcLogin: '500123456',
      metarpcInvestorPassword: 'investor-secret',
      mrpcApiKey: 'api-key-secret',
      metarpcTerminalId: '',
      metarpcAllowTerminalCreation: true,
      metarpcDeleteOnDisconnect: false,
      metarpcDemoOnly: true,
      metarpcReadOnly: true,
      metarpcLockTtlSec: 30,
      metarpcLockRenewMs: 60000,
      metarpcSymbolCacheTtlSec: 600,
      metarpcCallTimeoutMs: 5000,
      metarpcHost: 'mt5.mrpc.pro',
      metarpcPort: 443,
      metarpcTerminalExpirationMin: 60,
      metarpcSymbolMap: {},
      enabledSymbols: ['XAUUSD'],
    } as never;

    const provider = new MetaRpcMarketDataProvider(config, client, lockService);
    await provider.connect();
    await provider.disconnect();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    expect(client.disconnect).toHaveBeenCalledWith(false);
    expect(MarketDataProviderType.METARPC).toBe('METARPC');
    expect(new ConfigService()).toBeDefined();
  });
});
