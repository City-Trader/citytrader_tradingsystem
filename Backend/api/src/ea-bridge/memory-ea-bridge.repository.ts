import {
  AccountConnectionDto,
  AccountConnectionMethod,
  EaExecutionEventDto,
  EaExecutionRequestDto,
  EaExecutionStatus,
  Mt5AccountMode,
  PendingOrderDto,
  TradingRiskLimitDto,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  CreateEaExecutionRequestInput,
  CreateEnrollmentInput,
  EaBridgeRepository,
  EaConnectorTokenRecord,
  EaEnrollmentRecord,
  UpdateEaExecutionRequestInput,
  UpsertConnectionInput,
} from './ea-bridge-repository.interface';

interface LockEntry {
  ownerToken: string;
  commandId: string | null;
  expiresAtMs: number;
}

@Injectable()
export class MemoryEaBridgeRepository implements EaBridgeRepository {
  private readonly enrollments = new Map<string, EaEnrollmentRecord>();
  private readonly tokens = new Map<string, EaConnectorTokenRecord>();
  private readonly nonces = new Map<string, number>();
  private readonly connections = new Map<string, AccountConnectionDto>();
  private readonly riskLimits = new Map<string, TradingRiskLimitDto>();
  private readonly locks = new Map<string, LockEntry>();
  private readonly requests = new Map<string, EaExecutionRequestDto>();
  private readonly events = new Map<string, EaExecutionEventDto[]>();
  private readonly pendingOrders = new Map<string, PendingOrderDto[]>();
  private readonly cursors = new Map<string, string>();

  public async createEnrollment(input: CreateEnrollmentInput): Promise<EaEnrollmentRecord> {
    const rec: EaEnrollmentRecord = {
      id: randomUUID(),
      userId: input.userId,
      brokerAccountId: null,
      tokenHash: input.tokenHash,
      tokenPrefix: input.tokenPrefix,
      label: input.label,
      expectedLogin: input.expectedLogin,
      expectedServer: input.expectedServer,
      expectedBrokerSymbol: input.expectedBrokerSymbol,
      expiresAt: input.expiresAt,
      consumedAt: null,
      revokedAt: null,
      createdAt: new Date(),
    };
    this.enrollments.set(rec.id, rec);
    return { ...rec };
  }

  public async findEnrollmentByHash(tokenHash: string): Promise<EaEnrollmentRecord | null> {
    for (const e of this.enrollments.values()) {
      if (e.tokenHash === tokenHash) return { ...e };
    }
    return null;
  }

  public async consumeEnrollmentAtomic(
    enrollmentId: string,
    brokerAccountId: string,
  ): Promise<boolean> {
    const e = this.enrollments.get(enrollmentId);
    if (!e || e.consumedAt !== null || e.revokedAt !== null || e.expiresAt <= new Date()) {
      return false;
    }
    e.consumedAt = new Date();
    e.brokerAccountId = brokerAccountId;
    return true;
  }

  public async createToken(
    input: Omit<EaConnectorTokenRecord, 'id' | 'lastUsedAt' | 'lastIp' | 'revokedAt' | 'createdAt'>,
  ): Promise<EaConnectorTokenRecord> {
    const rec: EaConnectorTokenRecord = {
      ...input,
      id: randomUUID(),
      revokedAt: null,
      lastUsedAt: null,
      lastIp: null,
      createdAt: new Date(),
    };
    this.tokens.set(rec.id, rec);
    return { ...rec };
  }

  public async findTokenByHash(tokenHash: string): Promise<EaConnectorTokenRecord | null> {
    for (const t of this.tokens.values()) {
      if (t.tokenHash === tokenHash) return { ...t };
    }
    return null;
  }

  public async touchTokenUsage(tokenId: string, ip: string | null): Promise<void> {
    const t = this.tokens.get(tokenId);
    if (t) {
      t.lastUsedAt = new Date();
      t.lastIp = ip;
    }
  }

  public async revokeTokensForAccount(accountId: string, userId: string): Promise<number> {
    let count = 0;
    const now = new Date();
    for (const t of this.tokens.values()) {
      if (t.brokerAccountId === accountId && t.userId === userId && t.revokedAt === null) {
        t.revokedAt = now;
        count += 1;
      }
    }
    return count;
  }

  public async recordNonceIfFresh(tokenId: string, nonce: string, expiresAt: Date): Promise<boolean> {
    const nowMs = Date.now();
    for (const [k, exp] of this.nonces.entries()) {
      if (exp <= nowMs) this.nonces.delete(k);
    }
    const key = `${tokenId}:${nonce}`;
    if (this.nonces.has(key)) return false;
    this.nonces.set(key, expiresAt.getTime());
    return true;
  }

  public async upsertConnection(input: UpsertConnectionInput): Promise<AccountConnectionDto> {
    const existing = this.connections.get(input.brokerAccountId);
    const nowIso = new Date().toISOString();
    const next: AccountConnectionDto = {
      id: existing?.id ?? randomUUID(),
      brokerAccountId: input.brokerAccountId,
      connectionMethod: input.connectionMethod ?? existing?.connectionMethod ?? AccountConnectionMethod.EA_BRIDGE,
      canonicalSymbol: 'XAUUSD',
      brokerSymbol: input.brokerSymbol !== undefined ? input.brokerSymbol : (existing?.brokerSymbol ?? null),
      mt5TradeMode: input.mt5TradeMode ?? existing?.mt5TradeMode ?? Mt5AccountMode.UNKNOWN,
      demoVerifiedAt:
        input.demoVerifiedAt !== undefined
          ? input.demoVerifiedAt?.toISOString() ?? null
          : (existing?.demoVerifiedAt ?? null),
      connected: input.connected ?? existing?.connected ?? false,
      lastHeartbeatAt:
        input.lastHeartbeatAt !== undefined
          ? input.lastHeartbeatAt?.toISOString() ?? null
          : (existing?.lastHeartbeatAt ?? null),
      lastSyncAt:
        input.lastSyncAt !== undefined
          ? input.lastSyncAt?.toISOString() ?? null
          : (existing?.lastSyncAt ?? null),
      terminalCompany:
        input.terminalCompany !== undefined
          ? input.terminalCompany
          : (existing?.terminalCompany ?? null),
      terminalBuild:
        input.terminalBuild !== undefined
          ? input.terminalBuild
          : (existing?.terminalBuild ?? null),
      lastBid: input.lastBid !== undefined ? input.lastBid : (existing?.lastBid ?? null),
      lastAsk: input.lastAsk !== undefined ? input.lastAsk : (existing?.lastAsk ?? null),
      lastSpreadPoints:
        input.lastSpreadPoints !== undefined
          ? input.lastSpreadPoints
          : (existing?.lastSpreadPoints ?? null),
      marketOpen:
        input.marketOpen !== undefined ? input.marketOpen : (existing?.marketOpen ?? null),
      symbolSpec:
        input.symbolSpecJson !== undefined
          ? input.symbolSpecJson
          : (existing?.symbolSpec ?? null),
      demoExecutionAuthorized:
        input.demoExecutionAuthorized !== undefined
          ? input.demoExecutionAuthorized
          : (existing?.demoExecutionAuthorized ?? false),
      lastError: input.lastError !== undefined ? input.lastError : (existing?.lastError ?? null),
      updatedAt: nowIso,
    };
    this.connections.set(input.brokerAccountId, next);
    return { ...next };
  }

  public async getConnection(accountId: string): Promise<AccountConnectionDto | null> {
    const c = this.connections.get(accountId);
    return c ? { ...c } : null;
  }

  public async getRiskLimit(accountId: string): Promise<TradingRiskLimitDto | null> {
    const r = this.riskLimits.get(accountId);
    return r ? { ...r } : null;
  }

  public async upsertRiskLimit(
    accountId: string,
    patch: Partial<Omit<TradingRiskLimitDto, 'brokerAccountId' | 'updatedAt'>> & { updatedById?: string | null },
  ): Promise<TradingRiskLimitDto> {
    const existing = this.riskLimits.get(accountId);
    const next: TradingRiskLimitDto = {
      brokerAccountId: accountId,
      defaultVolume: patch.defaultVolume ?? existing?.defaultVolume ?? '0.01',
      maxVolume: patch.maxVolume ?? existing?.maxVolume ?? '0.10',
      maxOpenPositions: patch.maxOpenPositions ?? existing?.maxOpenPositions ?? 3,
      maxPendingOrders: patch.maxPendingOrders ?? existing?.maxPendingOrders ?? 3,
      requireStopLoss: patch.requireStopLoss ?? existing?.requireStopLoss ?? true,
      requireTakeProfit: patch.requireTakeProfit ?? existing?.requireTakeProfit ?? false,
      maxDeviationPoints: patch.maxDeviationPoints ?? existing?.maxDeviationPoints ?? 30,
      perAccountEmergencyStop:
        patch.perAccountEmergencyStop ?? existing?.perAccountEmergencyStop ?? false,
      perAccountStopReason:
        patch.perAccountStopReason !== undefined
          ? patch.perAccountStopReason
          : (existing?.perAccountStopReason ?? null),
      updatedAt: new Date().toISOString(),
    };
    this.riskLimits.set(accountId, next);
    return { ...next };
  }

  public async acquireExecutionLock(
    accountId: string,
    ownerToken: string,
    commandId: string | null,
    ttlSec: number,
  ): Promise<boolean> {
    const now = Date.now();
    const existing = this.locks.get(accountId);
    if (existing && existing.expiresAtMs > now && existing.ownerToken !== ownerToken) {
      return false;
    }
    this.locks.set(accountId, {
      ownerToken,
      commandId,
      expiresAtMs: now + ttlSec * 1000,
    });
    return true;
  }

  public async releaseExecutionLock(accountId: string, ownerToken: string): Promise<void> {
    const existing = this.locks.get(accountId);
    if (existing && existing.ownerToken === ownerToken) {
      this.locks.delete(accountId);
    }
  }

  public async createExecutionRequest(
    input: CreateEaExecutionRequestInput,
  ): Promise<EaExecutionRequestDto> {
    const nowIso = new Date().toISOString();
    const req: EaExecutionRequestDto = {
      id: randomUUID(),
      eaCommandId: input.eaCommandId,
      brokerAccountId: input.brokerAccountId,
      idempotencyKey: input.idempotencyKey,
      commandType: input.commandType,
      canonicalSymbol: 'XAUUSD',
      brokerSymbol: input.brokerSymbol,
      side: input.side,
      orderType: input.orderType,
      volume: input.volume,
      remainingVolume: input.remainingVolume,
      requestedPrice: input.requestedPrice,
      stopLoss: input.stopLoss,
      takeProfit: input.takeProfit,
      deviationPoints: input.deviationPoints,
      positionTicket: input.positionTicket,
      orderTicket: input.orderTicket,
      dealTicket: null,
      executionPrice: null,
      brokerRetcode: null,
      brokerMessage: null,
      status: input.status,
      isDemo: input.isDemo,
      verifiedDemoAt: input.verifiedDemoAt.toISOString(),
      sentAt: null,
      acknowledgedAt: null,
      executedAt: null,
      reconciledAt: null,
      expiresAt: input.expiresAt.toISOString(),
      createdAt: nowIso,
      updatedAt: nowIso,
      events: [],
    };
    this.requests.set(req.id, req);
    this.events.set(req.id, [
      {
        id: randomUUID(),
        fromStatus: null,
        toStatus: input.status,
        source: 'API',
        message: 'Execution request created.',
        createdAt: nowIso,
      },
    ]);
    return this.attachEvents(req, input.userId);
  }

  private reqUserMap = new Map<string, string>();

  private attachEvents(req: EaExecutionRequestDto, userId?: string): EaExecutionRequestDto {
    if (userId) this.reqUserMap.set(req.id, userId);
    return {
      ...req,
      events: [...(this.events.get(req.id) ?? [])],
    };
  }

  public async findExecutionByIdempotency(
    userId: string,
    accountId: string,
    idempotencyKey: string,
  ): Promise<EaExecutionRequestDto | null> {
    for (const r of this.requests.values()) {
      if (
        r.brokerAccountId === accountId &&
        r.idempotencyKey === idempotencyKey &&
        this.reqUserMap.get(r.id) === userId
      ) {
        return this.attachEvents(r);
      }
    }
    return null;
  }

  public async findExecutionByIdForUser(
    requestId: string,
    accountId: string,
    userId: string,
  ): Promise<EaExecutionRequestDto | null> {
    const r = this.requests.get(requestId);
    if (!r || r.brokerAccountId !== accountId || this.reqUserMap.get(r.id) !== userId) {
      return null;
    }
    return this.attachEvents(r);
  }

  public async findExecutionByCommandId(
    commandId: string,
    accountId: string,
  ): Promise<EaExecutionRequestDto | null> {
    for (const r of this.requests.values()) {
      if (r.eaCommandId === commandId && r.brokerAccountId === accountId) {
        return this.attachEvents(r);
      }
    }
    return null;
  }

  public async listExecutionsForAccount(
    accountId: string,
    userId: string,
    limit: number,
  ): Promise<EaExecutionRequestDto[]> {
    return Array.from(this.requests.values())
      .filter((r) => r.brokerAccountId === accountId && this.reqUserMap.get(r.id) === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((r) => this.attachEvents(r));
  }

  public async listQueuedCommandsForAccount(
    accountId: string,
    limit: number,
  ): Promise<EaExecutionRequestDto[]> {
    const now = Date.now();
    return Array.from(this.requests.values())
      .filter(
        (r) =>
          r.brokerAccountId === accountId &&
          r.status === EaExecutionStatus.QUEUED &&
          new Date(r.expiresAt).getTime() > now,
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit)
      .map((r) => this.attachEvents(r));
  }

  public async claimQueuedCommand(requestId: string, now: Date): Promise<boolean> {
    const r = this.requests.get(requestId);
    if (
      !r ||
      r.status !== EaExecutionStatus.QUEUED ||
      new Date(r.expiresAt).getTime() <= now.getTime()
    ) {
      return false;
    }
    const prev = r.status;
    r.status = EaExecutionStatus.SENT;
    r.sentAt = now.toISOString();
    r.updatedAt = now.toISOString();
    const list = this.events.get(requestId) ?? [];
    list.push({
      id: randomUUID(),
      fromStatus: prev,
      toStatus: EaExecutionStatus.SENT,
      source: 'EA_POLL',
      message: 'Command claimed atomically by authenticated MT5 EA.',
      createdAt: r.updatedAt,
    });
    this.events.set(requestId, list);
    return true;
  }

  public async updateExecutionStatus(
    requestId: string,
    fromStatus: EaExecutionStatus | null,
    update: UpdateEaExecutionRequestInput,
  ): Promise<EaExecutionRequestDto> {
    const r = this.requests.get(requestId);
    if (!r) throw new Error(`Execution request '${requestId}' not found.`);
    const prev = r.status;
    if (fromStatus && prev !== fromStatus) {
      return this.attachEvents(r);
    }
    r.status = update.status;
    if (update.orderTicket !== undefined) r.orderTicket = update.orderTicket;
    if (update.dealTicket !== undefined) r.dealTicket = update.dealTicket;
    if (update.positionTicket !== undefined) r.positionTicket = update.positionTicket;
    if (update.remainingVolume !== undefined) r.remainingVolume = update.remainingVolume;
    if (update.executionPrice !== undefined) r.executionPrice = update.executionPrice;
    if (update.brokerRetcode !== undefined) r.brokerRetcode = update.brokerRetcode;
    if (update.brokerMessage !== undefined) r.brokerMessage = update.brokerMessage;
    if (update.sentAt) r.sentAt = update.sentAt.toISOString();
    if (update.acknowledgedAt) r.acknowledgedAt = update.acknowledgedAt.toISOString();
    if (update.executedAt) r.executedAt = update.executedAt.toISOString();
    if (update.reconciledAt) r.reconciledAt = update.reconciledAt.toISOString();
    r.updatedAt = new Date().toISOString();
    const list = this.events.get(requestId) ?? [];
    list.push({
      id: randomUUID(),
      fromStatus: prev,
      toStatus: update.status,
      source: update.source,
      message: update.message ?? null,
      createdAt: r.updatedAt,
    });
    this.events.set(requestId, list);
    return this.attachEvents(r);
  }

  public async replacePendingOrders(
    accountId: string,
    _userId: string,
    orders: PendingOrderDto[],
  ): Promise<void> {
    this.pendingOrders.set(accountId, orders.map((o) => ({ ...o })));
  }

  public async getPendingOrders(accountId: string, _userId: string): Promise<PendingOrderDto[]> {
    return (this.pendingOrders.get(accountId) ?? []).map((o) => ({ ...o }));
  }

  public async upsertSyncCursor(
    accountId: string,
    streamName: string,
    cursorValue: string,
  ): Promise<void> {
    this.cursors.set(`${accountId}:${streamName}`, cursorValue);
  }

  public async getSyncCursor(accountId: string, streamName: string): Promise<string | null> {
    return this.cursors.get(`${accountId}:${streamName}`) ?? null;
  }
}
