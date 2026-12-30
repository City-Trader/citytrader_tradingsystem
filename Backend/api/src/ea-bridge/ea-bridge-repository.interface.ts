import {
  AccountConnectionDto,
  AccountConnectionMethod,
  EaCommandType,
  EaExecutionRequestDto,
  EaExecutionStatus,
  EaPendingOrderType,
  EaSymbolSpecDto,
  Mt5AccountMode,
  PendingOrderDto,
  PositionSide,
  TradingRiskLimitDto,
} from '@bui-help/shared-types';

export const EA_BRIDGE_REPOSITORY = Symbol('EA_BRIDGE_REPOSITORY');

export interface EaEnrollmentRecord {
  id: string;
  userId: string;
  brokerAccountId: string | null;
  tokenHash: string;
  tokenPrefix: string;
  label: string | null;
  expectedLogin: string | null;
  expectedServer: string | null;
  expectedBrokerSymbol: string;
  expiresAt: Date;
  consumedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface EaConnectorTokenRecord {
  id: string;
  brokerAccountId: string;
  userId: string;
  tokenHash: string;
  tokenPrefix: string;
  signingSecretEncrypted: string;
  encryptionKeyVersion: number;
  scopes: string[];
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  lastIp: string | null;
  createdAt: Date;
}

export interface CreateEnrollmentInput {
  userId: string;
  tokenHash: string;
  tokenPrefix: string;
  label: string | null;
  expectedLogin: string | null;
  expectedServer: string | null;
  expectedBrokerSymbol: string;
  expiresAt: Date;
}

export interface UpsertConnectionInput {
  brokerAccountId: string;
  connectionMethod: AccountConnectionMethod;
  canonicalSymbol: 'XAUUSD';
  brokerSymbol?: string | null;
  mt5TradeMode?: Mt5AccountMode;
  demoVerifiedAt?: Date | null;
  connected?: boolean;
  lastHeartbeatAt?: Date | null;
  lastSyncAt?: Date | null;
  terminalCompany?: string | null;
  terminalBuild?: string | null;
  lastBid?: string | null;
  lastAsk?: string | null;
  lastSpreadPoints?: string | null;
  marketOpen?: boolean | null;
  symbolSpecJson?: EaSymbolSpecDto | null;
  demoExecutionAuthorized?: boolean;
  lastError?: string | null;
}

export interface CreateEaExecutionRequestInput {
  eaCommandId: string;
  userId: string;
  brokerAccountId: string;
  idempotencyKey: string;
  commandType: EaCommandType;
  canonicalSymbol: 'XAUUSD';
  brokerSymbol: string;
  side: PositionSide | null;
  orderType: EaPendingOrderType | null;
  volume: string | null;
  remainingVolume: string | null;
  requestedPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  deviationPoints: number;
  positionTicket: string | null;
  orderTicket: string | null;
  status: EaExecutionStatus;
  isDemo: boolean;
  verifiedDemoAt: Date;
  expiresAt: Date;
  correlationId: string;
}

export interface UpdateEaExecutionRequestInput {
  status: EaExecutionStatus;
  source: string;
  message?: string | null;
  payloadJson?: Record<string, unknown> | null;
  orderTicket?: string | null;
  dealTicket?: string | null;
  positionTicket?: string | null;
  remainingVolume?: string | null;
  executionPrice?: string | null;
  brokerRetcode?: number | null;
  brokerMessage?: string | null;
  sentAt?: Date;
  acknowledgedAt?: Date;
  executedAt?: Date;
  reconciledAt?: Date;
}

export interface EaBridgeRepository {
  createEnrollment(input: CreateEnrollmentInput): Promise<EaEnrollmentRecord>;
  findEnrollmentByHash(tokenHash: string): Promise<EaEnrollmentRecord | null>;
  consumeEnrollmentAtomic(enrollmentId: string, brokerAccountId: string): Promise<boolean>;

  createToken(input: Omit<EaConnectorTokenRecord, 'id' | 'lastUsedAt' | 'lastIp' | 'revokedAt' | 'createdAt'>): Promise<EaConnectorTokenRecord>;
  findTokenByHash(tokenHash: string): Promise<EaConnectorTokenRecord | null>;
  touchTokenUsage(tokenId: string, ip: string | null): Promise<void>;
  revokeTokensForAccount(accountId: string, userId: string): Promise<number>;

  recordNonceIfFresh(tokenId: string, nonce: string, expiresAt: Date): Promise<boolean>;

  upsertConnection(input: UpsertConnectionInput): Promise<AccountConnectionDto>;
  getConnection(accountId: string): Promise<AccountConnectionDto | null>;

  getRiskLimit(accountId: string): Promise<TradingRiskLimitDto | null>;
  upsertRiskLimit(
    accountId: string,
    patch: Partial<Omit<TradingRiskLimitDto, 'brokerAccountId' | 'updatedAt'>> & { updatedById?: string | null },
  ): Promise<TradingRiskLimitDto>;

  acquireExecutionLock(
    accountId: string,
    ownerToken: string,
    commandId: string | null,
    ttlSec: number,
  ): Promise<boolean>;
  releaseExecutionLock(accountId: string, ownerToken: string): Promise<void>;

  createExecutionRequest(input: CreateEaExecutionRequestInput): Promise<EaExecutionRequestDto>;
  findExecutionByIdempotency(
    userId: string,
    accountId: string,
    idempotencyKey: string,
  ): Promise<EaExecutionRequestDto | null>;
  findExecutionByIdForUser(
    requestId: string,
    accountId: string,
    userId: string,
  ): Promise<EaExecutionRequestDto | null>;
  findExecutionByCommandId(
    commandId: string,
    accountId: string,
  ): Promise<EaExecutionRequestDto | null>;
  listExecutionsForAccount(
    accountId: string,
    userId: string,
    limit: number,
  ): Promise<EaExecutionRequestDto[]>;
  listQueuedCommandsForAccount(accountId: string, limit: number): Promise<EaExecutionRequestDto[]>;
  /** Atomically transitions a single QUEUED command to SENT so concurrent EA instances never double-claim. */
  claimQueuedCommand(requestId: string, now: Date): Promise<boolean>;
  updateExecutionStatus(
    requestId: string,
    fromStatus: EaExecutionStatus | null,
    update: UpdateEaExecutionRequestInput,
  ): Promise<EaExecutionRequestDto>;

  replacePendingOrders(accountId: string, userId: string, orders: PendingOrderDto[]): Promise<void>;
  getPendingOrders(accountId: string, userId: string): Promise<PendingOrderDto[]>;

  upsertSyncCursor(accountId: string, streamName: string, cursorValue: string): Promise<void>;
  getSyncCursor(accountId: string, streamName: string): Promise<string | null>;
}
