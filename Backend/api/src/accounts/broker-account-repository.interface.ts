import {
  AccountConnectionMethod,
  AccountHistoryItemDto,
  AccountType,
  BrokerAccountStatus,
  MarketDataProviderType,
  PositionSide,
} from '@bui-help/shared-types';

export const BROKER_ACCOUNT_REPOSITORY = Symbol('BROKER_ACCOUNT_REPOSITORY');

export type BrokerServerEnvironment = 'MOCK' | 'DEMO' | 'LIVE';

export class BrokerServerConflictError extends Error {
  constructor(
    public readonly code: string,
    public readonly existingProvider: MarketDataProviderType,
    public readonly existingEnvironment: BrokerServerEnvironment,
    public readonly requestedProvider: MarketDataProviderType,
    public readonly requestedEnvironment: BrokerServerEnvironment,
  ) {
    super(
      `Broker server '${code}' already exists with provider='${existingProvider}' environment='${existingEnvironment}', conflicting with requested provider='${requestedProvider}' environment='${requestedEnvironment}'.`,
    );
    this.name = 'BrokerServerConflictError';
  }
}

export interface ResolveBrokerServerInput {
  code: string;
  provider: MarketDataProviderType;
  environment: BrokerServerEnvironment;
}

export interface BrokerServerRecord {
  id: string;
  code: string;
  name: string;
  provider: MarketDataProviderType;
  environment: BrokerServerEnvironment;
}

export interface BrokerAccountRecord {
  id: string;
  userId: string;
  brokerServerId: string;
  brokerServerCode: string;
  brokerServerName: string;
  provider: MarketDataProviderType;
  accountLogin: string;
  accountLabel: string | null;
  accountType: AccountType;
  currency: string;
  isCentAccount: boolean;
  isSimulated: boolean;
  leverage: number | null;
  status: BrokerAccountStatus;
  credentialRef: string | null;
  encryptedCredentials: string | null;
  encryptionKeyVersion: number | null;
  tradingEnabled: boolean;
  demoSimulatedTrading: boolean;
  syncVersion: number;
  lastBalance: string | null;
  lastEquity: string | null;
  lastMargin: string | null;
  lastFreeMargin: string | null;
  lastMarginLevel?: string | null;
  lastPendingOrderCount?: number | null;
  connectionMethod?: AccountConnectionMethod;
  lastSyncedAt: Date | null;
  lastErrorCode: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PositionSnapshotWriteInput {
  userId: string;
  brokerAccountId: string;
  brokerServerId: string;
  positionTicket: string;
  symbol: string;
  side: PositionSide;
  volume: string;
  openPrice: string;
  currentPrice: string;
  stopLoss: string | null;
  takeProfit: string | null;
  swap: string;
  commission: string;
  profit: string;
  magicNumber: string | null;
  comment: string | null;
  isOpen: boolean;
  openedAt: Date;
  closedAt?: Date | null;
  closePrice?: string | null;
  exitReason?: string | null;
}

export interface PositionSnapshotRecord {
  positionTicket: string;
  symbol: string;
  side: PositionSide;
  volume: string;
  openPrice: string;
  currentPrice: string;
  stopLoss: string | null;
  takeProfit: string | null;
  swap: string;
  commission: string;
  profit: string;
  magicNumber: string | null;
  comment: string | null;
  isOpen: boolean;
  openedAt: Date;
  closedAt: Date | null;
  closePrice: string | null;
  exitReason: string | null;
  capturedAt: Date;
}

export interface CreateBrokerAccountInput {
  userId: string;
  brokerServerId: string;
  provider: MarketDataProviderType;
  accountLogin: string;
  accountLabel: string | null;
  accountType: AccountType;
  currency: string;
  isCentAccount: boolean;
  isSimulated: boolean;
  status: BrokerAccountStatus;
  credentialRef: string | null;
  encryptedCredentials: string | null;
  encryptionKeyVersion: number | null;
  demoSimulatedTrading: boolean;
  connectionMethod?: AccountConnectionMethod;
}

export interface UpdateBrokerAccountSyncInput {
  status: BrokerAccountStatus;
  leverage: number | null;
  lastBalance: string | null;
  lastEquity: string | null;
  lastMargin: string | null;
  lastFreeMargin: string | null;
  lastMarginLevel?: string | null;
  lastPendingOrderCount?: number | null;
  lastSyncedAt: Date;
  lastErrorCode: string | null;
}

export interface BrokerAccountRepository {
  resolveBrokerServer(input: ResolveBrokerServerInput): Promise<BrokerServerRecord>;
  /** @deprecated Use resolveBrokerServer() for explicit provider & environment matching. */
  findOrCreateMockServer(code: string): Promise<BrokerServerRecord>;
  findByIdForUser(accountId: string, userId: string): Promise<BrokerAccountRecord | null>;
  findByUserAndLogin(
    userId: string,
    brokerServerId: string,
    accountLogin: string,
  ): Promise<BrokerAccountRecord | null>;
  listByUser(userId: string): Promise<BrokerAccountRecord[]>;
  create(input: CreateBrokerAccountInput): Promise<BrokerAccountRecord>;
  updateSync(
    accountId: string,
    userId: string,
    input: UpdateBrokerAccountSyncInput,
  ): Promise<BrokerAccountRecord>;
  softDelete(accountId: string, userId: string): Promise<boolean>;
  replaceOpenPositions(
    accountId: string,
    userId: string,
    positions: PositionSnapshotWriteInput[],
  ): Promise<void>;
  getOpenPositions(accountId: string, userId: string): Promise<PositionSnapshotRecord[]>;
  replaceHistory(
    accountId: string,
    userId: string,
    items: AccountHistoryItemDto[],
    brokerServerId: string,
  ): Promise<void>;
  getHistory(
    accountId: string,
    userId: string,
    page: number,
    limit: number,
  ): Promise<{ items: PositionSnapshotRecord[]; total: number }>;
}
