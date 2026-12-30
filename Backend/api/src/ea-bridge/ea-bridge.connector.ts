import {
  AccountConnectionDto,
  AccountConnectionMethod,
  BrokerAccountDto,
  BrokerPositionDto,
  EaExecutionRequestDto,
  EaSymbolSpecDto,
  MarketDataProviderType,
  PendingOrderDto,
} from '@bui-help/shared-types';
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
  BROKER_ACCOUNT_REPOSITORY,
  BrokerAccountRepository,
} from '../accounts/broker-account-repository.interface';
import { AccountsService } from '../accounts/accounts.service';
import {
  ClosePositionInput,
  ConnectorAccountContext,
  ConnectorQuoteDto,
  MarketOrderCommandInput,
  ModifyPendingOrderInput,
  ModifyPositionInput,
  PendingOrderCommandInput,
  TradingConnector,
} from '../broker/interfaces/trading-connector.interface';
import { TradingConnectorRegistry } from '../broker/trading-connector.registry';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { EaBridgeService } from './ea-bridge.service';
import { EA_BRIDGE_REPOSITORY, EaBridgeRepository } from './ea-bridge-repository.interface';

/**
 * Per-account EA_BRIDGE implementation of the unified TradingConnector interface.
 * Registers itself with TradingConnectorRegistry so future Cloud adapters can plug in
 * without modifying the execution engine.
 */
@Injectable()
export class EaBridgeConnector implements TradingConnector, OnModuleInit {
  public readonly connectionMethod = AccountConnectionMethod.EA_BRIDGE;
  public readonly providerType = MarketDataProviderType.EA_BRIDGE;

  constructor(
    private readonly registry: TradingConnectorRegistry,
    private readonly eaService: EaBridgeService,
    private readonly accounts: AccountsService,
    @Inject(EA_BRIDGE_REPOSITORY) private readonly eaRepo: EaBridgeRepository,
    @Inject(BROKER_ACCOUNT_REPOSITORY) private readonly accountRepo: BrokerAccountRepository,
  ) {}

  public onModuleInit(): void {
    this.registry.register(this);
  }

  public async connect(ctx: ConnectorAccountContext): Promise<AccountConnectionDto | null> {
    return this.eaRepo.getConnection(ctx.accountId);
  }

  public async disconnect(ctx: ConnectorAccountContext, correlationId: string): Promise<void> {
    await this.eaService.revokeEaCredentials(
      this.syntheticPrincipal(ctx.userId),
      ctx.accountId,
      correlationId,
    );
  }

  public async getConnectionStatus(ctx: ConnectorAccountContext): Promise<AccountConnectionDto | null> {
    return this.eaService.getConnectionStatus(this.syntheticPrincipal(ctx.userId), ctx.accountId);
  }

  public async getAccountInfo(ctx: ConnectorAccountContext): Promise<BrokerAccountDto> {
    return this.accounts.getOwned(ctx.accountId, ctx.userId);
  }

  public async getPositions(ctx: ConnectorAccountContext): Promise<BrokerPositionDto[]> {
    const snaps = await this.accountRepo.getOpenPositions(ctx.accountId, ctx.userId);
    return snaps.map((s) => ({
      positionTicket: s.positionTicket,
      symbol: s.symbol,
      side: s.side,
      volume: s.volume,
      openPrice: s.openPrice,
      currentPrice: s.currentPrice,
      stopLoss: s.stopLoss,
      takeProfit: s.takeProfit,
      swap: s.swap,
      commission: s.commission,
      profit: s.profit,
      magicNumber: s.magicNumber,
      comment: s.comment,
      openedAtUtc: s.openedAt.toISOString(),
      capturedAtUtc: s.capturedAt.toISOString(),
      isSimulated: false,
    }));
  }

  public async getPendingOrders(ctx: ConnectorAccountContext): Promise<PendingOrderDto[]> {
    return this.eaRepo.getPendingOrders(ctx.accountId, ctx.userId);
  }

  public async getSymbolSpecification(
    ctx: ConnectorAccountContext,
    _symbol: string,
  ): Promise<EaSymbolSpecDto | null> {
    const conn = await this.eaRepo.getConnection(ctx.accountId);
    return conn?.symbolSpec ?? null;
  }

  public async getQuote(
    ctx: ConnectorAccountContext,
    _symbol: string,
  ): Promise<ConnectorQuoteDto | null> {
    const conn = await this.eaRepo.getConnection(ctx.accountId);
    if (!conn || !conn.brokerSymbol || !conn.lastBid || !conn.lastAsk) return null;
    return {
      canonicalSymbol: 'XAUUSD',
      brokerSymbol: conn.brokerSymbol,
      bid: conn.lastBid,
      ask: conn.lastAsk,
      spreadPoints: conn.lastSpreadPoints ?? '0',
      marketOpen: conn.marketOpen ?? false,
      capturedAtUtc: conn.lastHeartbeatAt ?? conn.updatedAt,
    };
  }

  // Security: do NOT silently synthesize 'trading:execute:ea-demo' on internal calls.
  // Execution must originate from an explicitly authorized principal (EaTradingController).
  public executeMarketOrder(input: MarketOrderCommandInput): Promise<EaExecutionRequestDto> {
    return this.eaService.queueMarketOrder(this.syntheticPrincipal(input.userId, []), input, true);
  }

  public placePendingOrder(input: PendingOrderCommandInput): Promise<EaExecutionRequestDto> {
    return this.eaService.queuePendingOrder(this.syntheticPrincipal(input.userId, []), input, true);
  }

  public cancelPendingOrder(
    userId: string,
    accountId: string,
    orderTicket: string,
    idempotencyKey: string,
    correlationId: string,
  ): Promise<EaExecutionRequestDto> {
    return this.eaService.queueCancelPending(
      this.syntheticPrincipal(userId, []),
      accountId,
      orderTicket,
      idempotencyKey,
      correlationId,
      true,
    );
  }

  public modifyPendingOrder(input: ModifyPendingOrderInput): Promise<EaExecutionRequestDto> {
    return this.eaService.queueModifyPending(this.syntheticPrincipal(input.userId, []), input, true);
  }

  public modifyPosition(input: ModifyPositionInput): Promise<EaExecutionRequestDto> {
    return this.eaService.queueModifyPosition(this.syntheticPrincipal(input.userId, []), input, true);
  }

  public closePosition(input: ClosePositionInput): Promise<EaExecutionRequestDto> {
    return this.eaService.queueClosePosition(this.syntheticPrincipal(input.userId, []), input, false, true);
  }

  public partialClosePosition(input: ClosePositionInput): Promise<EaExecutionRequestDto> {
    return this.eaService.queueClosePosition(this.syntheticPrincipal(input.userId, []), input, true, true);
  }

  public reconcileExecution(
    userId: string,
    accountId: string,
    requestId: string,
    correlationId: string,
  ): Promise<EaExecutionRequestDto> {
    return this.eaService.reconcileExecution(
      this.syntheticPrincipal(userId),
      accountId,
      requestId,
      correlationId,
    );
  }

  private syntheticPrincipal(
    userId: string,
    permissions: AuthenticatedPrincipal['permissions'] = ['accounts:read:own'],
  ): AuthenticatedPrincipal {
    return {
      userId,
      sessionId: 'connector-internal',
      tokenVersion: 0,
      email: '',
      emailVerified: true,
      roles: [],
      permissions,
      ibStatus: 'NONE',
    };
  }
}
