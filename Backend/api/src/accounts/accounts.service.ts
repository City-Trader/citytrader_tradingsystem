import {
  AccountStreamEvent,
  AccountType,
  AuditOutcome,
  BrokerAccountDto,
  BrokerAccountStatus,
  ErrorCode,
  MarketDataProviderType,
  TradingSafetyStatusDto,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import {
  QuoteHint,
  TRADING_ACCOUNT_PROVIDER,
  TradingAccountProvider,
} from '../broker/interfaces/trading-account-provider.interface';
import {
  METARPC_CLIENT_ADAPTER,
  MetaRpcReadOnlyClient,
} from '../broker/metarpc/metarpc-client.interface';
import { MetaRpcTradingAccountProvider } from '../broker/providers/metarpc-trading-account.provider';
import {
  LirunexTradingAccountProvider,
  MT5BridgeTradingAccountProvider,
  MetaApiTradingAccountProvider,
} from '../broker/providers/unconfigured-trading-account.providers';
import { CredentialVaultService } from '../broker/services/credential-vault.service';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { MarketDataService } from '../market-data/market-data.service';
import { CACHE_EVENT_BUS, CacheAndEventBus } from '../redis/event-bus.interface';
import {
  BROKER_ACCOUNT_REPOSITORY,
  BrokerAccountRecord,
  BrokerAccountRepository,
} from './broker-account-repository.interface';
import { ConnectAccountDto } from './dto/accounts.dto';

export const ACCOUNT_EVENTS_CHANNEL = 'account:events';

@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);
  private sequence = 0;

  private readonly lastMarginLevels = new Map<string, string | null>();
  private readonly lastPendingCounts = new Map<string, number>();

  constructor(
    private readonly config: AppConfigService,
    @Inject(BROKER_ACCOUNT_REPOSITORY) private readonly repo: BrokerAccountRepository,
    @Inject(TRADING_ACCOUNT_PROVIDER) private readonly provider: TradingAccountProvider,
    private readonly vault: CredentialVaultService,
    private readonly marketData: MarketDataService,
    private readonly audit: AuditService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    @Optional() @Inject(METARPC_CLIENT_ADAPTER) private readonly metaRpcClient?: MetaRpcReadOnlyClient,
  ) {}

  public getCurrentSequence(): number {
    return this.sequence;
  }

  public getProvidersStatus(): TradingSafetyStatusDto {
    return {
      globalTradingEnabled: this.config.globalTradingEnabled,
      liveTradingEnabled: this.config.liveTradingEnabled,
      demoSimulatedTradingAllowed: this.config.demoSimulatedTradingEnabled,
      emergencyStopActive: false,
      emergencyStopReason: null,
      activeTradingAccountProvider: this.provider.providerType,
      isSimulatedProvider: this.provider.isSimulated,
      providers: [
        this.provider.providerType === MarketDataProviderType.MOCK
          ? this.provider.getHealth()
          : {
              provider: MarketDataProviderType.MOCK,
              configured: true,
              isSimulated: true,
              supportsLiveTrading: false,
              message: 'Simulated MOCK demo trading provider available in non-production.',
            },
        new LirunexTradingAccountProvider().getHealth(),
        new MetaApiTradingAccountProvider().getHealth(),
        new MT5BridgeTradingAccountProvider().getHealth(),
        this.provider.providerType === MarketDataProviderType.METARPC
          ? this.provider.getHealth()
          : new MetaRpcTradingAccountProvider(this.config, this.metaRpcClient).getHealth(),
      ],
      disclaimer:
        'Live real-money trading is strictly disabled in Phase 5. Only explicitly labeled SIMULATED MOCK demo accounts may run previewed/confirmed demo actions in non-production.',
    };
  }

  public async connect(
    principal: AuthenticatedPrincipal,
    dto: ConnectAccountDto,
    correlationId: string,
  ): Promise<BrokerAccountDto> {
    const requestedProvider = dto.provider ?? MarketDataProviderType.MOCK;
    const isMetaRpcReadOnlyAllowed =
      requestedProvider === MarketDataProviderType.METARPC &&
      this.provider.providerType === MarketDataProviderType.METARPC &&
      this.config.metarpcEnabled;

    if (requestedProvider !== MarketDataProviderType.MOCK && !isMetaRpcReadOnlyAllowed) {
      await this.audit.log({
        actorUserId: principal.userId,
        actorRole: principal.roles.join(','),
        action: 'BROKER_ACCOUNT_CONNECTED',
        resourceType: 'BROKER_ACCOUNT',
        outcome: AuditOutcome.FAILURE,
        correlationId,
        metadata: { provider: requestedProvider, reason: 'PROVIDER_NOT_CONFIGURED' },
      });
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        `Provider '${requestedProvider}' is not configured or authorized yet. Use MOCK for simulated Phase 5 demo accounts.`,
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: requestedProvider },
      );
    }

    if (requestedProvider === MarketDataProviderType.MOCK && this.config.isProduction) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'MOCK simulated broker accounts cannot be connected in production.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const serverCode = (dto.brokerServerCode ?? this.config.marketBrokerServer).trim().toUpperCase();
    const server = await this.repo.findOrCreateMockServer(serverCode);
    const existing = await this.repo.findByUserAndLogin(
      principal.userId,
      server.id,
      dto.accountLogin.trim(),
    );
    if (existing) {
      throw new AppException(
        ErrorCode.ACCOUNT_ALREADY_LINKED,
        'This broker account login is already linked to your profile.',
        HttpStatus.CONFLICT,
      );
    }

    const accountType = dto.accountType ?? AccountType.DEMO;
    const isLiveType = accountType === AccountType.LIVE || accountType === AccountType.CENT_LIVE;
    if (isMetaRpcReadOnlyAllowed && isLiveType) {
      throw new AppException(
        ErrorCode.LIVE_TRADING_BLOCKED,
        'Only DEMO/CENT_DEMO accounts may be linked with read-only METARPC in Phase 6.1.',
        HttpStatus.FORBIDDEN,
        { provider: requestedProvider },
      );
    }
    if (
      isMetaRpcReadOnlyAllowed &&
      this.config.metarpcLogin.trim() &&
      dto.accountLogin.trim() !== this.config.metarpcLogin.trim()
    ) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Requested account login does not match the configured authorized read-only MetaRPC DEMO login.',
        HttpStatus.FORBIDDEN,
        { provider: requestedProvider },
      );
    }
    const isCent =
      accountType === AccountType.CENT_DEMO ||
      accountType === AccountType.CENT_LIVE ||
      dto.currency === 'USC';
    const currency = dto.currency ?? (isCent ? 'USC' : 'USD');

    // Real/LIVE account types and METARPC read-only broker accounts are NEVER marked simulated.
    const isSimulated = requestedProvider === MarketDataProviderType.MOCK && !isLiveType;
    const demoSimulatedTrading =
      isSimulated && this.config.demoSimulatedTradingEnabled && dto.enableDemoSimulation !== false;

    const encrypted = dto.credentialSecret ? this.vault.encrypt(dto.credentialSecret) : null;
    const credentialRef =
      dto.externalSecretRef?.trim() ||
      (isMetaRpcReadOnlyAllowed
        ? `metarpc://${principal.userId}/${this.config.metarpcServer}/${dto.accountLogin.trim()}`
        : `mock://${principal.userId}/${randomUUID()}`);

    const created = await this.repo.create({
      userId: principal.userId,
      brokerServerId: server.id,
      provider: requestedProvider,
      accountLogin: dto.accountLogin.trim(),
      accountLabel: dto.accountLabel?.trim() || null,
      accountType,
      currency,
      isCentAccount: isCent,
      isSimulated,
      status:
        isSimulated || isMetaRpcReadOnlyAllowed
          ? BrokerAccountStatus.CONNECTED
          : BrokerAccountStatus.PENDING,
      credentialRef,
      encryptedCredentials: encrypted?.ciphertext ?? null,
      encryptionKeyVersion: encrypted?.keyVersion ?? null,
      demoSimulatedTrading,
    });

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'BROKER_ACCOUNT_CONNECTED',
      resourceType: 'BROKER_ACCOUNT',
      resourceId: created.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        provider: created.provider,
        accountType: created.accountType,
        currency: created.currency,
        isSimulated: created.isSimulated,
        hasCredentialsStored: Boolean(created.encryptedCredentials),
        demoSimulatedTrading: created.demoSimulatedTrading,
      },
    });

    if (isSimulated || isMetaRpcReadOnlyAllowed) {
      return this.syncAccount(principal, created.id, correlationId);
    }

    const dtoOut = this.toDto(created);
    await this.publishEvent({
      type: 'account:updated',
      accountId: created.id,
      userId: principal.userId,
      isSimulated: created.isSimulated,
      account: dtoOut,
    });
    return dtoOut;
  }

  public async listOwned(userId: string): Promise<BrokerAccountDto[]> {
    const accounts = await this.repo.listByUser(userId);
    return accounts.map((a) => this.toDto(a));
  }

  public async getOwnedRecordOrThrow(accountId: string, userId: string): Promise<BrokerAccountRecord> {
    const acc = await this.repo.findByIdForUser(accountId, userId);
    if (!acc) {
      // Return 404 (not 403) so attackers cannot enumerate another user's account IDs.
      throw new AppException(
        ErrorCode.ACCOUNT_NOT_FOUND,
        'Broker account not found.',
        HttpStatus.NOT_FOUND,
      );
    }
    return acc;
  }

  public async getOwned(accountId: string, userId: string): Promise<BrokerAccountDto> {
    const acc = await this.getOwnedRecordOrThrow(accountId, userId);
    return this.toDto(acc);
  }

  public async disconnect(
    principal: AuthenticatedPrincipal,
    accountId: string,
    correlationId: string,
  ): Promise<{ disconnected: true; accountId: string }> {
    const acc = await this.getOwnedRecordOrThrow(accountId, principal.userId);
    await this.repo.softDelete(acc.id, principal.userId);

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'BROKER_ACCOUNT_DISCONNECTED',
      resourceType: 'BROKER_ACCOUNT',
      resourceId: acc.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { brokerServerCode: acc.brokerServerCode, isSimulated: acc.isSimulated },
    });

    await this.publishEvent({
      type: 'account:deleted',
      accountId: acc.id,
      userId: principal.userId,
      isSimulated: acc.isSimulated,
    });

    return { disconnected: true, accountId: acc.id };
  }

  public getQuoteHint(): QuoteHint | null {
    const q = this.marketData.getLatestQuoteSync('XAUUSD');
    if (!q) return null;
    return {
      bid: q.bid,
      ask: q.ask,
      digits: 2,
      timeMsc: q.time_msc,
    };
  }

  public async syncAccount(
    principal: AuthenticatedPrincipal,
    accountId: string,
    correlationId: string,
  ): Promise<BrokerAccountDto> {
    const acc = await this.getOwnedRecordOrThrow(accountId, principal.userId);
    const isMetaRpcDemo =
      acc.provider === MarketDataProviderType.METARPC &&
      (acc.accountType === AccountType.DEMO || acc.accountType === AccountType.CENT_DEMO);
    if (!acc.isSimulated && !isMetaRpcDemo) {
      // Live/non-simulated accounts cannot pull fake data from MockTradingAccountProvider.
      return this.toDto(acc);
    }

    if (this.provider.providerType !== acc.provider) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        `Active provider '${this.provider.providerType}' does not match account provider '${acc.provider}'.`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const credRef = acc.credentialRef ?? `mock://${acc.userId}/${acc.id}`;
    const quoteHint = this.getQuoteHint();

    const [summary, openPositions, pendingOrders, historyItems] = await Promise.all([
      this.provider.getAccountSummary(credRef, {
        accountLogin: acc.accountLogin,
        brokerServer: acc.brokerServerCode,
        accountType: acc.accountType,
        currency: acc.currency,
        quoteHint,
      }),
      this.provider.getOpenPositions(credRef, {
        accountLogin: acc.accountLogin,
        currency: acc.currency,
        quoteHint,
      }),
      this.provider.getPendingOrders(credRef),
      this.provider.getTradeHistory(credRef),
    ]);

    if (isMetaRpcDemo && summary.accountLogin !== acc.accountLogin) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Connected MetaRPC account login does not match the requested broker account login.',
        HttpStatus.FORBIDDEN,
        { provider: acc.provider },
      );
    }

    this.lastMarginLevels.set(acc.id, summary.marginLevel ?? null);
    this.lastPendingCounts.set(acc.id, pendingOrders.length);

    await this.repo.replaceOpenPositions(
      acc.id,
      acc.userId,
      openPositions.map((p) => ({
        userId: acc.userId,
        brokerAccountId: acc.id,
        brokerServerId: acc.brokerServerId,
        positionTicket: p.positionTicket,
        symbol: p.symbol,
        side: p.side,
        volume: p.volume,
        openPrice: p.openPrice,
        currentPrice: p.currentPrice,
        stopLoss: p.stopLoss,
        takeProfit: p.takeProfit,
        swap: p.swap,
        commission: p.commission,
        profit: p.profit,
        magicNumber: p.magicNumber,
        comment: p.comment,
        isOpen: true,
        openedAt: new Date(p.openedAtUtc),
      })),
    );
    await this.repo.replaceHistory(acc.id, acc.userId, historyItems, acc.brokerServerId);

    const updated = await this.repo.updateSync(acc.id, acc.userId, {
      status: BrokerAccountStatus.CONNECTED,
      leverage: summary.leverage,
      lastBalance: summary.balance,
      lastEquity: summary.equity,
      lastMargin: summary.margin,
      lastFreeMargin: summary.freeMargin,
      lastSyncedAt: new Date(),
      lastErrorCode: null,
    });

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'BROKER_ACCOUNT_SYNCED',
      resourceType: 'BROKER_ACCOUNT',
      resourceId: acc.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        isSimulated: acc.isSimulated,
        openPositionCount: openPositions.length,
        balance: summary.balance,
        equity: summary.equity,
      },
    });

    const dtoOut = this.toDto(updated);
    await this.publishEvent({
      type: 'account:updated',
      accountId: updated.id,
      userId: principal.userId,
      isSimulated: updated.isSimulated,
      account: dtoOut,
    });

    return dtoOut;
  }

  public async publishEvent(
    event: Omit<AccountStreamEvent, 'sequence' | 'emittedAt'>,
  ): Promise<AccountStreamEvent> {
    this.sequence += 1;
    const full: AccountStreamEvent = {
      ...event,
      sequence: this.sequence,
      emittedAt: new Date().toISOString(),
    };
    try {
      await this.bus.publish(ACCOUNT_EVENTS_CHANNEL, JSON.stringify(full));
    } catch (err) {
      this.logger.warn(
        { accountId: event.accountId, err: err instanceof Error ? err.message : err },
        'Failed publishing account stream event.',
      );
    }
    return full;
  }

  public toDto(record: BrokerAccountRecord): BrokerAccountDto {
    return {
      id: record.id,
      userId: record.userId,
      brokerServerId: record.brokerServerId,
      brokerServerCode: record.brokerServerCode,
      brokerServerName: record.brokerServerName,
      provider: record.provider,
      accountLogin: record.accountLogin,
      accountLabel: record.accountLabel,
      accountType: record.accountType,
      currency: record.currency,
      isCentAccount: record.isCentAccount,
      isSimulated: record.isSimulated,
      leverage: record.leverage,
      status: record.status,
      hasCredentialsStored: Boolean(record.encryptedCredentials),
      credentialRefPresent: Boolean(record.credentialRef),
      encryptionKeyVersion: record.encryptionKeyVersion,
      tradingEnabled: record.tradingEnabled,
      demoSimulatedTrading: record.demoSimulatedTrading,
      syncVersion: record.syncVersion,
      lastBalance: record.lastBalance,
      lastEquity: record.lastEquity,
      lastMargin: record.lastMargin,
      lastFreeMargin: record.lastFreeMargin,
      ...(this.lastMarginLevels.has(record.id)
        ? { lastMarginLevel: this.lastMarginLevels.get(record.id) ?? null }
        : {}),
      ...(this.lastPendingCounts.has(record.id)
        ? { lastPendingOrderCount: this.lastPendingCounts.get(record.id) }
        : {}),
      lastSyncedAt: record.lastSyncedAt?.toISOString() ?? null,
      lastErrorCode: record.lastErrorCode,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }
}
