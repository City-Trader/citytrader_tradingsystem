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
import { EmergencyStopService } from '../trading/emergency-stop.service';
import {
  BROKER_ACCOUNT_REPOSITORY,
  BrokerAccountRecord,
  BrokerAccountRepository,
  BrokerServerConflictError,
  BrokerServerEnvironment,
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
    private readonly emergencyStop: EmergencyStopService,
    @Optional() @Inject(METARPC_CLIENT_ADAPTER) private readonly metaRpcClient?: MetaRpcReadOnlyClient,
  ) {}

  public getCurrentSequence(): number {
    return this.sequence;
  }

  private async readSafeEmergencyStop(): Promise<{ active: boolean; reason: string | null }> {
    try {
      const state = await this.emergencyStop.getAuthoritativeState();
      if (!state || typeof state !== 'object' || typeof state.active !== 'boolean') {
        return {
          active: true,
          reason: 'Emergency state verification unavailable (failing closed).',
        };
      }
      if (!state.active) {
        return { active: false, reason: null };
      }
      const safeReason =
        typeof state.reason === 'string' && state.reason.trim()
          ? state.reason.trim().slice(0, 240)
          : 'Account linking paused by administrator.';
      return { active: true, reason: safeReason };
    } catch {
      return {
        active: true,
        reason: 'Emergency state verification unavailable (failing closed).',
      };
    }
  }

  private async assertEmergencyStopInactive(
    principal: AuthenticatedPrincipal,
    correlationId: string,
    stage: string,
    requestedProvider?: MarketDataProviderType,
  ): Promise<void> {
    const emergency = await this.readSafeEmergencyStop();
    if (!emergency.active) {
      return;
    }
    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'BROKER_ACCOUNT_CONNECTED',
      resourceType: 'BROKER_ACCOUNT',
      outcome: AuditOutcome.DENIED,
      correlationId,
      metadata: {
        provider: requestedProvider ?? null,
        stage,
        reason: 'EMERGENCY_STOP_ACTIVE',
      },
    });
    throw new AppException(
      ErrorCode.TRADING_DISABLED,
      `Account linking is paused: ${emergency.reason ?? 'emergency stop is active'}.`,
      HttpStatus.SERVICE_UNAVAILABLE,
      { emergencyStopActive: true },
    );
  }

  public async getProvidersStatus(): Promise<TradingSafetyStatusDto> {
    const emergency = await this.readSafeEmergencyStop();
    const isMockEnvAllowed =
      !this.config.isProduction &&
      !this.config.isDeployed &&
      (this.config.nodeEnv === 'development' || this.config.nodeEnv === 'test');

    return {
      globalTradingEnabled: this.config.globalTradingEnabled,
      liveTradingEnabled: this.config.liveTradingEnabled,
      demoSimulatedTradingAllowed: this.config.demoSimulatedTradingEnabled,
      emergencyStopActive: emergency.active,
      emergencyStopReason: emergency.reason,
      activeTradingAccountProvider: this.provider.providerType,
      isSimulatedProvider: this.provider.isSimulated,
      providers: [
        this.provider.providerType === MarketDataProviderType.MOCK
          ? {
              ...this.provider.getHealth(),
              configured: isMockEnvAllowed && this.provider.getHealth().configured,
            }
          : {
              provider: MarketDataProviderType.MOCK,
              configured: isMockEnvAllowed,
              isSimulated: true,
              supportsLiveTrading: false,
              message: isMockEnvAllowed
                ? 'Simulated MOCK demo trading provider available in non-production.'
                : 'Simulated MOCK demo trading provider is disabled in staging and production.',
            },
        new LirunexTradingAccountProvider().getHealth(),
        new MetaApiTradingAccountProvider().getHealth(),
        new MT5BridgeTradingAccountProvider().getHealth(),
        this.provider.providerType === MarketDataProviderType.METARPC
          ? this.provider.getHealth()
          : new MetaRpcTradingAccountProvider(this.config, this.metaRpcClient).getHealth(),
      ],
      disclaimer:
        'Live real-money trading is strictly disabled. Only explicitly authorized read-only DEMO/CENT_DEMO accounts may be linked; MOCK simulation is restricted to development and test.',
    };
  }

  public async connect(
    principal: AuthenticatedPrincipal,
    dto: ConnectAccountDto,
    correlationId: string,
  ): Promise<BrokerAccountDto> {
    // Defense-in-depth authorization checks independent of controller guards & Frontend UI.
    if (!principal?.userId) {
      throw new AppException(ErrorCode.UNAUTHORIZED, 'Authentication required.', HttpStatus.UNAUTHORIZED);
    }
    if (!principal.emailVerified) {
      throw new AppException(
        ErrorCode.EMAIL_VERIFICATION_REQUIRED,
        'Verify your email address before connecting a broker account.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (!Array.isArray(principal.permissions) || !principal.permissions.includes('accounts:manage:own')) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'You do not have permission to link broker accounts.',
        HttpStatus.FORBIDDEN,
      );
    }

    const requestedProvider = dto.provider ?? MarketDataProviderType.MOCK;
    const accountType = dto.accountType ?? AccountType.DEMO;
    const normalizedLogin = typeof dto.accountLogin === 'string' ? dto.accountLogin.trim() : '';

    // 1. Check authoritative emergency stop BEFORE any provider/server/account work.
    await this.assertEmergencyStopInactive(principal, correlationId, 'PRE_CHECK', requestedProvider);

    // 2. Reject LIVE and CENT_LIVE for ALL providers (including MOCK).
    if (accountType === AccountType.LIVE || accountType === AccountType.CENT_LIVE) {
      await this.audit.log({
        actorUserId: principal.userId,
        actorRole: principal.roles.join(','),
        action: 'BROKER_ACCOUNT_CONNECTED',
        resourceType: 'BROKER_ACCOUNT',
        outcome: AuditOutcome.DENIED,
        correlationId,
        metadata: { provider: requestedProvider, accountType, reason: 'LIVE_ACCOUNT_BLOCKED' },
      });
      throw new AppException(
        ErrorCode.LIVE_TRADING_BLOCKED,
        'Only DEMO and CENT_DEMO accounts may be linked.',
        HttpStatus.FORBIDDEN,
        { provider: requestedProvider, accountType },
      );
    }

    // 3. Validate provider strictly against the active configured read-only provider.
    const supportedProvider =
      requestedProvider === MarketDataProviderType.MOCK ||
      requestedProvider === MarketDataProviderType.METARPC;
    if (!supportedProvider || this.provider.providerType !== requestedProvider) {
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
        `Provider '${requestedProvider}' is not active or configured on this backend.`,
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: requestedProvider },
      );
    }

    if (this.provider.supportsLiveTrading || !this.provider.getHealth().configured) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        `Provider '${requestedProvider}' is not eligible for read-only demo account linking.`,
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: requestedProvider },
      );
    }

    const isMock = requestedProvider === MarketDataProviderType.MOCK;
    const isMetaRpc = requestedProvider === MarketDataProviderType.METARPC;

    if (isMock) {
      const isMockEnvAllowed =
        !this.config.isProduction &&
        !this.config.isDeployed &&
        (this.config.nodeEnv === 'development' || this.config.nodeEnv === 'test');
      if (!isMockEnvAllowed) {
        await this.audit.log({
          actorUserId: principal.userId,
          actorRole: principal.roles.join(','),
          action: 'BROKER_ACCOUNT_CONNECTED',
          resourceType: 'BROKER_ACCOUNT',
          outcome: AuditOutcome.DENIED,
          correlationId,
          metadata: { provider: requestedProvider, reason: 'MOCK_DISABLED_IN_ENV' },
        });
        throw new AppException(
          ErrorCode.PROVIDER_NOT_CONFIGURED,
          'MOCK simulated broker accounts cannot be connected in staging or production.',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
    }

    let resolvedServerCode: string;
    let targetEnvironment: BrokerServerEnvironment;

    if (isMetaRpc) {
      if (
        !this.config.metarpcEnabled ||
        !this.config.metarpcConfigured ||
        !this.config.metarpcDemoOnly ||
        !this.config.metarpcReadOnly ||
        !this.metaRpcClient ||
        this.metaRpcClient.adapterKind === 'UNAVAILABLE_LICENSE_GATE'
      ) {
        await this.audit.log({
          actorUserId: principal.userId,
          actorRole: principal.roles.join(','),
          action: 'BROKER_ACCOUNT_CONNECTED',
          resourceType: 'BROKER_ACCOUNT',
          outcome: AuditOutcome.FAILURE,
          correlationId,
          metadata: { provider: requestedProvider, reason: 'METARPC_NOT_ELIGIBLE' },
        });
        throw new AppException(
          ErrorCode.PROVIDER_NOT_CONFIGURED,
          'METARPC read-only demo provider is not configured or authorized.',
          HttpStatus.SERVICE_UNAVAILABLE,
          { provider: requestedProvider },
        );
      }

      // Server-managed METARPC accounts NEVER accept client-supplied secrets or external refs.
      if (dto.credentialSecret !== undefined || dto.externalSecretRef !== undefined) {
        await this.audit.log({
          actorUserId: principal.userId,
          actorRole: principal.roles.join(','),
          action: 'BROKER_ACCOUNT_CONNECTED',
          resourceType: 'BROKER_ACCOUNT',
          outcome: AuditOutcome.DENIED,
          correlationId,
          metadata: { provider: requestedProvider, reason: 'CLIENT_CREDENTIALS_REJECTED' },
        });
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          'Client-supplied credentials or secret references are not allowed for server-managed METARPC accounts.',
          HttpStatus.BAD_REQUEST,
        );
      }

      const configuredServer = (this.config.metarpcServer ?? '').trim();
      const configuredLogin = (this.config.metarpcLogin ?? '').trim();
      if (!configuredServer || !configuredLogin) {
        throw new AppException(
          ErrorCode.PROVIDER_NOT_CONFIGURED,
          'Authorized METARPC demo server or login is not configured.',
          HttpStatus.SERVICE_UNAVAILABLE,
          { provider: requestedProvider },
        );
      }

      const suppliedServer = typeof dto.brokerServerCode === 'string' ? dto.brokerServerCode.trim() : '';
      if (suppliedServer && suppliedServer.toUpperCase() !== configuredServer.toUpperCase()) {
        throw new AppException(
          ErrorCode.FORBIDDEN,
          'Requested broker server does not match the configured authorized MetaRPC DEMO server.',
          HttpStatus.FORBIDDEN,
          { provider: requestedProvider },
        );
      }

      if (normalizedLogin !== configuredLogin) {
        throw new AppException(
          ErrorCode.FORBIDDEN,
          'Requested account login does not match the configured authorized read-only MetaRPC DEMO login.',
          HttpStatus.FORBIDDEN,
          { provider: requestedProvider },
        );
      }

      resolvedServerCode = configuredServer.toUpperCase();
      targetEnvironment = 'DEMO';
    } else {
      const suppliedServer = typeof dto.brokerServerCode === 'string' ? dto.brokerServerCode.trim() : '';
      const fallbackMockServer = (this.config.marketBrokerServer ?? 'MOCK-DEMO-01').trim() || 'MOCK-DEMO-01';
      resolvedServerCode = (suppliedServer || fallbackMockServer).toUpperCase();
      targetEnvironment = 'MOCK';
    }

    const isCent =
      accountType === AccountType.CENT_DEMO || dto.currency === 'USC';
    const currency = dto.currency ?? (isCent ? 'USC' : 'USD');

    // 4. Recheck emergency stop BEFORE creating/resolving any broker server record.
    await this.assertEmergencyStopInactive(principal, correlationId, 'PRE_SERVER_RESOLVE', requestedProvider);

    let server;
    try {
      server = await this.repo.resolveBrokerServer({
        code: resolvedServerCode,
        provider: requestedProvider,
        environment: targetEnvironment,
      });
    } catch (err) {
      if (err instanceof BrokerServerConflictError) {
        throw new AppException(
          ErrorCode.CONFLICT,
          `Broker server '${err.code}' conflicts with the requested provider or environment.`,
          HttpStatus.CONFLICT,
          { code: err.code },
        );
      }
      throw err;
    }

    const existing = await this.repo.findByUserAndLogin(
      principal.userId,
      server.id,
      normalizedLogin,
    );
    if (existing) {
      throw new AppException(
        ErrorCode.ACCOUNT_ALREADY_LINKED,
        'This broker account login is already linked to your profile.',
        HttpStatus.CONFLICT,
      );
    }

    // 5. Final authoritative emergency stop recheck immediately before persisting account/credentials.
    await this.assertEmergencyStopInactive(principal, correlationId, 'PRE_PERSIST', requestedProvider);

    // METARPC accounts are NEVER marked simulated and NEVER store client credentials.
    const isSimulated = isMock;
    const demoSimulatedTrading =
      isSimulated && this.config.demoSimulatedTradingEnabled && dto.enableDemoSimulation !== false;

    const encrypted =
      isMock && dto.credentialSecret ? this.vault.encrypt(dto.credentialSecret) : null;
    const credentialRef = isMetaRpc
      ? `metarpc://${principal.userId}/${resolvedServerCode}/${normalizedLogin}`
      : dto.externalSecretRef?.trim() || `mock://${principal.userId}/${randomUUID()}`;

    const created = await this.repo.create({
      userId: principal.userId,
      brokerServerId: server.id,
      provider: requestedProvider,
      accountLogin: normalizedLogin,
      accountLabel: dto.accountLabel?.trim() || null,
      accountType,
      currency,
      isCentAccount: isCent,
      isSimulated,
      status: BrokerAccountStatus.CONNECTED,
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
        brokerServerCode: created.brokerServerCode,
        environment: targetEnvironment,
        accountType: created.accountType,
        currency: created.currency,
        isSimulated: created.isSimulated,
        hasCredentialsStored: Boolean(created.encryptedCredentials),
        demoSimulatedTrading: created.demoSimulatedTrading,
      },
    });

    return this.syncAccount(principal, created.id, correlationId);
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
    if (
      isMetaRpcDemo &&
      summary.brokerServer.trim().toUpperCase() !== acc.brokerServerCode.trim().toUpperCase()
    ) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Connected MetaRPC broker server does not match the linked broker server.',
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
      lastMarginLevel: summary.marginLevel ?? null,
      lastPendingOrderCount: pendingOrders.length,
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
      ...(record.lastMarginLevel !== undefined
        ? { lastMarginLevel: record.lastMarginLevel ?? null }
        : this.lastMarginLevels.has(record.id)
          ? { lastMarginLevel: this.lastMarginLevels.get(record.id) ?? null }
          : {}),
      ...(record.lastPendingOrderCount !== undefined && record.lastPendingOrderCount !== null
        ? { lastPendingOrderCount: record.lastPendingOrderCount }
        : this.lastPendingCounts.has(record.id)
          ? { lastPendingOrderCount: this.lastPendingCounts.get(record.id) }
          : {}),
      lastSyncedAt: record.lastSyncedAt?.toISOString() ?? null,
      lastErrorCode: record.lastErrorCode,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }
}
