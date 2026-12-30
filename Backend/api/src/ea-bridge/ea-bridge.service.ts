import {
  AccountConnectionDto,
  AccountConnectionMethod,
  AccountType,
  AuditOutcome,
  BrokerAccountStatus,
  EaCommandDto,
  EaCommandType,
  EaCredentialIssuedDto,
  EaEnrollmentCreatedDto,
  EaExecutionRequestDto,
  EaExecutionStatus,
  ErrorCode,
  MarketDataProviderType,
  Mt5AccountMode,
  PendingOrderDto,
  PositionSide,
  TradingRiskLimitDto,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import Decimal from 'decimal.js';
import { AccountsService } from '../accounts/accounts.service';
import {
  BROKER_ACCOUNT_REPOSITORY,
  BrokerAccountRecord,
  BrokerAccountRepository,
} from '../accounts/broker-account-repository.interface';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { CredentialVaultService } from '../broker/services/credential-vault.service';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { EmergencyStopService } from '../trading/emergency-stop.service';
import {
  ClosePositionInput,
  MarketOrderCommandInput,
  ModifyPendingOrderInput,
  ModifyPositionInput,
  PendingOrderCommandInput,
} from '../broker/interfaces/trading-connector.interface';
import {
  CompleteEaEnrollmentDto,
  CreateEaEnrollmentDto,
  EaCommandAckDto,
  EaCommandResultDto,
  EaHeartbeatDto,
  EaSyncSnapshotDto,
  UpdateTradingRiskLimitDto,
} from './dto/ea-bridge.dto';
import {
  EA_BRIDGE_REPOSITORY,
  EaBridgeRepository,
} from './ea-bridge-repository.interface';
import { generateOpaqueToken, sha256Hex } from './ea-crypto.util';
import { EaValidationService } from './ea-validation.service';
import { AuthenticatedEaContext } from './ea-auth.guard';

const COMMAND_TTL_SEC = 120;

@Injectable()
export class EaBridgeService {
  private readonly logger = new Logger(EaBridgeService.name);

  constructor(
    private readonly config: AppConfigService,
    @Inject(EA_BRIDGE_REPOSITORY) private readonly eaRepo: EaBridgeRepository,
    @Inject(BROKER_ACCOUNT_REPOSITORY) private readonly accountRepo: BrokerAccountRepository,
    private readonly accounts: AccountsService,
    private readonly vault: CredentialVaultService,
    private readonly validator: EaValidationService,
    private readonly emergencyStop: EmergencyStopService,
    private readonly audit: AuditService,
  ) {}

  public async createEnrollment(
    principal: AuthenticatedPrincipal,
    dto: CreateEaEnrollmentDto,
    correlationId: string,
  ): Promise<EaEnrollmentCreatedDto> {
    this.assertEaConnectorEnabled();
    if (!principal.emailVerified) {
      throw new AppException(
        ErrorCode.EMAIL_VERIFICATION_REQUIRED,
        'Verify your email address before connecting an MT5 Demo EA.',
        HttpStatus.FORBIDDEN,
      );
    }

    const expectedBrokerSymbol = this.validator.normalizeBrokerSymbol(
      dto.expectedBrokerSymbol?.trim() || 'XAUUSD',
    );
    const token = generateOpaqueToken('ct_enr', 24);
    const expiresAt = new Date(Date.now() + this.config.eaEnrollmentTtlMin * 60_000);

    const rec = await this.eaRepo.createEnrollment({
      userId: principal.userId,
      tokenHash: token.hash,
      tokenPrefix: token.tokenPrefix,
      label: dto.label?.trim() || null,
      expectedLogin: dto.expectedLogin?.trim() || null,
      expectedServer: dto.expectedServer?.trim() || null,
      expectedBrokerSymbol,
      expiresAt,
    });

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'EA_ENROLLMENT_CREATED',
      resourceType: 'EA_ENROLLMENT',
      resourceId: rec.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        expectedBrokerSymbol,
        hasExpectedLogin: Boolean(rec.expectedLogin),
        expiresAt: expiresAt.toISOString(),
      },
    });

    return {
      enrollmentId: rec.id,
      enrollmentToken: token.raw,
      expiresAt: expiresAt.toISOString(),
      demoOnly: true,
      canonicalSymbol: 'XAUUSD',
      expectedBrokerSymbol,
      expectedLogin: rec.expectedLogin,
      expectedServer: rec.expectedServer,
      instructions:
        'Enter this single-use enrollment token into CityTraderConnector.mq5 on a verified MT5 DEMO account ONLY. Add your City Trader API domain to MT5 Tools -> Options -> Expert Advisors -> Allow WebRequest.',
    };
  }

  public async completeEnrollment(
    dto: CompleteEaEnrollmentDto,
    correlationId: string,
    ip: string | null,
  ): Promise<EaCredentialIssuedDto> {
    this.assertEaConnectorEnabled();

    const enrollment = await this.eaRepo.findEnrollmentByHash(sha256Hex(dto.enrollmentToken.trim()));
    if (
      !enrollment ||
      enrollment.consumedAt !== null ||
      enrollment.revokedAt !== null ||
      enrollment.expiresAt <= new Date()
    ) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Enrollment token is invalid, expired, or already used.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Independent server-side DEMO verification (never trusts REAL/CONTEST/UNKNOWN).
    try {
      this.validator.assertVerifiedDemoMode(dto.mt5TradeMode, dto.accountType);
    } catch (err) {
      await this.audit.log({
        actorUserId: enrollment.userId,
        action: 'EA_ENROLLMENT_REJECTED',
        resourceType: 'EA_ENROLLMENT',
        resourceId: enrollment.id,
        targetUserId: enrollment.userId,
        outcome: AuditOutcome.DENIED,
        correlationId,
        ipAddress: ip,
        metadata: {
          reason: 'NON_DEMO_ACCOUNT_REJECTED',
          reportedMode: String(dto.mt5TradeMode ?? 'UNKNOWN'),
        },
      });
      throw err;
    }

    // Strictly XAUUSD canonical mapping.
    this.validator.assertCanonicalXauusd(dto.symbolSpec.canonicalSymbol);
    const brokerSymbol = this.validator.normalizeBrokerSymbol(dto.symbolSpec.brokerSymbol);
    if (
      enrollment.expectedBrokerSymbol &&
      brokerSymbol.toUpperCase() !== enrollment.expectedBrokerSymbol.toUpperCase()
    ) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `EA reported broker symbol '${brokerSymbol}', which does not match expected mapping '${enrollment.expectedBrokerSymbol}'.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const login = dto.accountLogin.trim();
    const serverCode = dto.brokerServer.trim().toUpperCase();
    if (enrollment.expectedLogin && login !== enrollment.expectedLogin) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'MT5 login does not match the expected enrollment login.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (enrollment.expectedServer && serverCode !== enrollment.expectedServer.toUpperCase()) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'MT5 broker server does not match the expected enrollment server.',
        HttpStatus.FORBIDDEN,
      );
    }

    const server = await this.accountRepo.resolveBrokerServer({
      code: serverCode,
      provider: MarketDataProviderType.EA_BRIDGE,
      environment: 'DEMO',
    });

    const isCent = dto.currency === 'USC' || dto.accountType === AccountType.CENT_DEMO;
    const accountType: AccountType.DEMO | AccountType.CENT_DEMO = isCent
      ? AccountType.CENT_DEMO
      : AccountType.DEMO;

    let account = await this.accountRepo.findByUserAndLogin(enrollment.userId, server.id, login);
    if (!account) {
      account = await this.accountRepo.create({
        userId: enrollment.userId,
        brokerServerId: server.id,
        provider: MarketDataProviderType.EA_BRIDGE,
        accountLogin: login,
        accountLabel: enrollment.label ?? `MT5 EA Demo (${serverCode})`,
        accountType,
        currency: dto.currency,
        isCentAccount: isCent,
        isSimulated: false,
        status: BrokerAccountStatus.CONNECTED,
        credentialRef: `ea://${enrollment.userId}/${serverCode}/${login}`,
        encryptedCredentials: null,
        encryptionKeyVersion: null,
        demoSimulatedTrading: false,
        connectionMethod: AccountConnectionMethod.EA_BRIDGE,
      });
    }

    const consumed = await this.eaRepo.consumeEnrollmentAtomic(enrollment.id, account.id);
    if (!consumed) {
      throw new AppException(
        ErrorCode.CONFLICT,
        'Enrollment token was already consumed.',
        HttpStatus.CONFLICT,
      );
    }

    // Revoke any prior EA tokens on this account and issue fresh account-scoped token + HMAC secret.
    await this.eaRepo.revokeTokensForAccount(account.id, enrollment.userId);
    const eaToken = generateOpaqueToken('ct_ea', 32);
    const signingSecret = generateOpaqueToken('ct_sig', 32);
    const encSecret = this.vault.encrypt(signingSecret.raw);
    const expiresAt = new Date(Date.now() + this.config.eaTokenTtlDays * 86_400_000);

    const tokenRec = await this.eaRepo.createToken({
      brokerAccountId: account.id,
      userId: enrollment.userId,
      tokenHash: eaToken.hash,
      tokenPrefix: eaToken.tokenPrefix,
      signingSecretEncrypted: encSecret.ciphertext,
      encryptionKeyVersion: encSecret.keyVersion,
      scopes: ['ea:heartbeat', 'ea:sync', 'ea:commands'],
      expiresAt,
    });

    const now = new Date();
    const conn = await this.eaRepo.upsertConnection({
      brokerAccountId: account.id,
      connectionMethod: AccountConnectionMethod.EA_BRIDGE,
      canonicalSymbol: 'XAUUSD',
      brokerSymbol,
      mt5TradeMode: Mt5AccountMode.DEMO,
      demoVerifiedAt: now,
      connected: true,
      lastHeartbeatAt: now,
      terminalCompany: dto.terminalCompany?.trim() ?? null,
      terminalBuild: dto.terminalBuild?.trim() ?? null,
      lastBid: dto.symbolSpec.bid,
      lastAsk: dto.symbolSpec.ask,
      lastSpreadPoints: dto.symbolSpec.spreadPoints,
      marketOpen: dto.symbolSpec.marketOpen,
      symbolSpecJson: { ...dto.symbolSpec, canonicalSymbol: 'XAUUSD', brokerSymbol },
      demoExecutionAuthorized: false, // Requires explicit authorization grant
      lastError: null,
    });

    // Ensure conservative Demo risk limits exist by default.
    await this.getOrInitRiskLimits(account.id);

    await this.audit.log({
      actorUserId: enrollment.userId,
      action: 'EA_ENROLLMENT_COMPLETED',
      resourceType: 'BROKER_ACCOUNT',
      resourceId: account.id,
      targetUserId: enrollment.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      ipAddress: ip,
      metadata: {
        connectionId: conn.id,
        brokerServerCode: serverCode,
        brokerSymbol,
        mt5TradeMode: 'DEMO',
      },
    });

    await this.accounts.publishEvent({
      type: 'account:updated',
      accountId: account.id,
      userId: enrollment.userId,
      isSimulated: false,
      account: this.accounts.toDto(account),
    });

    return {
      accountId: account.id,
      connectionId: conn.id,
      eaTokenId: tokenRec.id,
      eaToken: eaToken.raw,
      signingSecret: signingSecret.raw,
      expiresAt: expiresAt.toISOString(),
      accountType,
      canonicalSymbol: 'XAUUSD',
      brokerSymbol,
      commandPollIntervalMs: this.config.eaCommandPollIntervalMs,
      heartbeatIntervalMs: this.config.eaHeartbeatIntervalMs,
      demoExecutionAuthorized: conn.demoExecutionAuthorized,
    };
  }

  public async handleHeartbeat(
    ea: AuthenticatedEaContext,
    dto: EaHeartbeatDto,
    correlationId: string,
  ): Promise<{ ok: true; demoVerified: true; serverTimeUtc: string; executionAuthorized: boolean }> {
    const acc = await this.assertMatchingEaAccount(ea, dto.accountLogin, dto.brokerServer);

    try {
      this.validator.assertVerifiedDemoMode(dto.mt5TradeMode, acc.accountType);
    } catch (err) {
      await this.eaRepo.upsertConnection({
        brokerAccountId: acc.id,
        connectionMethod: AccountConnectionMethod.EA_BRIDGE,
        canonicalSymbol: 'XAUUSD',
        mt5TradeMode: Mt5AccountMode.UNKNOWN,
        demoVerifiedAt: null,
        connected: false,
        demoExecutionAuthorized: false,
        lastError: 'MT5 account mode failed DEMO verification.',
      });
      await this.eaRepo.revokeTokensForAccount(acc.id, acc.userId);
      await this.audit.log({
        actorUserId: acc.userId,
        action: 'EA_ENROLLMENT_REJECTED',
        resourceType: 'BROKER_ACCOUNT',
        resourceId: acc.id,
        outcome: AuditOutcome.DENIED,
        correlationId,
        metadata: { reason: 'HEARTBEAT_NON_DEMO_REVOKED', reportedMode: dto.mt5TradeMode },
      });
      throw err;
    }

    const now = new Date();
    const conn = await this.eaRepo.upsertConnection({
      brokerAccountId: acc.id,
      connectionMethod: AccountConnectionMethod.EA_BRIDGE,
      canonicalSymbol: 'XAUUSD',
      mt5TradeMode: Mt5AccountMode.DEMO,
      demoVerifiedAt: now,
      connected: true,
      lastHeartbeatAt: now,
      ...(dto.bid !== undefined ? { lastBid: dto.bid } : {}),
      ...(dto.ask !== undefined ? { lastAsk: dto.ask } : {}),
      ...(dto.spreadPoints !== undefined ? { lastSpreadPoints: dto.spreadPoints } : {}),
      ...(dto.marketOpen !== undefined ? { marketOpen: dto.marketOpen } : {}),
      lastError: dto.lastError?.trim() || null,
    });

    return {
      ok: true,
      demoVerified: true,
      serverTimeUtc: now.toISOString(),
      executionAuthorized: conn.demoExecutionAuthorized,
    };
  }

  public async handleSync(
    ea: AuthenticatedEaContext,
    dto: EaSyncSnapshotDto,
    correlationId: string,
  ): Promise<{ ok: true; openPositions: number; pendingOrders: number }> {
    const acc = await this.assertMatchingEaAccount(ea, dto.accountLogin, dto.brokerServer);
    this.validator.assertVerifiedDemoMode(dto.mt5TradeMode, acc.accountType);

    const existingConn = await this.eaRepo.getConnection(acc.id);
    if (dto.symbolSpec) {
      this.validator.assertCanonicalXauusd(dto.symbolSpec.canonicalSymbol);
      const specSym = this.validator.normalizeBrokerSymbol(dto.symbolSpec.brokerSymbol);
      if (existingConn?.brokerSymbol && existingConn.brokerSymbol.toUpperCase() !== specSym.toUpperCase()) {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          `Symbol mapping mismatch: expected '${existingConn.brokerSymbol}', got '${specSym}'.`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    const now = new Date();
    const mappedSym = existingConn?.brokerSymbol ?? dto.symbolSpec?.brokerSymbol ?? 'XAUUSD';

    await this.accountRepo.replaceOpenPositions(
      acc.id,
      acc.userId,
      dto.positions.map((p) => ({
        userId: acc.userId,
        brokerAccountId: acc.id,
        brokerServerId: acc.brokerServerId,
        positionTicket: p.positionTicket,
        symbol: p.symbol,
        side: p.side,
        volume: p.volume,
        openPrice: p.openPrice,
        currentPrice: p.currentPrice,
        stopLoss: p.stopLoss ?? null,
        takeProfit: p.takeProfit ?? null,
        swap: p.swap,
        commission: p.commission,
        profit: p.profit,
        magicNumber: p.magicNumber ?? null,
        comment: p.comment ?? null,
        isOpen: true,
        openedAt: new Date(p.openedAtUtc),
      })),
    );

    const pending: PendingOrderDto[] = dto.pendingOrders.map((o) => ({
      orderTicket: o.orderTicket,
      symbol: o.symbol,
      orderType: o.orderType,
      volume: o.volume,
      price: o.price,
      stopLoss: o.stopLoss ?? null,
      takeProfit: o.takeProfit ?? null,
      comment: o.comment ?? null,
      placedAtUtc: o.placedAtUtc,
      expiresAtUtc: o.expiresAtUtc ?? null,
      isSimulated: false,
    }));
    await this.eaRepo.replacePendingOrders(acc.id, acc.userId, pending);

    if (dto.historyCursor) {
      await this.eaRepo.upsertSyncCursor(acc.id, 'deals', dto.historyCursor);
    }

    const updated = await this.accountRepo.updateSync(acc.id, acc.userId, {
      status: BrokerAccountStatus.CONNECTED,
      leverage: dto.leverage,
      lastBalance: dto.balance,
      lastEquity: dto.equity,
      lastMargin: dto.margin,
      lastFreeMargin: dto.freeMargin,
      lastMarginLevel: dto.marginLevel ?? null,
      lastPendingOrderCount: pending.length,
      lastSyncedAt: now,
      lastErrorCode: null,
    });

    await this.eaRepo.upsertConnection({
      brokerAccountId: acc.id,
      connectionMethod: AccountConnectionMethod.EA_BRIDGE,
      canonicalSymbol: 'XAUUSD',
      brokerSymbol: mappedSym,
      mt5TradeMode: Mt5AccountMode.DEMO,
      demoVerifiedAt: now,
      connected: true,
      lastHeartbeatAt: now,
      lastSyncAt: now,
      ...(dto.symbolSpec
        ? {
            lastBid: dto.symbolSpec.bid,
            lastAsk: dto.symbolSpec.ask,
            lastSpreadPoints: dto.symbolSpec.spreadPoints,
            marketOpen: dto.symbolSpec.marketOpen,
            symbolSpecJson: { ...dto.symbolSpec, canonicalSymbol: 'XAUUSD', brokerSymbol: mappedSym },
          }
        : {}),
      lastError: null,
    });

    await this.accounts.publishEvent({
      type: 'account:updated',
      accountId: acc.id,
      userId: acc.userId,
      isSimulated: false,
      account: this.accounts.toDto(updated),
    });

    this.logger.debug({ accountId: acc.id, correlationId }, 'Synchronized EA Demo snapshot.');

    return {
      ok: true,
      openPositions: dto.positions.length,
      pendingOrders: pending.length,
    };
  }

  public async pollCommands(ea: AuthenticatedEaContext, limit = 5): Promise<EaCommandDto[]> {
    const conn = await this.eaRepo.getConnection(ea.accountId);
    if (!conn || conn.mt5TradeMode !== Mt5AccountMode.DEMO || !conn.demoVerifiedAt) {
      return [];
    }

    const queued = await this.eaRepo.listQueuedCommandsForAccount(
      ea.accountId,
      Math.max(1, Math.min(limit, 10)),
    );
    const commands: EaCommandDto[] = [];
    const now = new Date();
    for (const req of queued) {
      // Atomic conditional QUEUED -> SENT claim prevents concurrent EA instances
      // or retries from ever delivering the same command twice.
      const claimed = await this.eaRepo.claimQueuedCommand(req.id, now);
      if (!claimed) {
        continue;
      }
      commands.push({
        commandId: req.eaCommandId,
        executionRequestId: req.id,
        accountId: req.brokerAccountId,
        commandType: req.commandType,
        canonicalSymbol: 'XAUUSD',
        brokerSymbol: req.brokerSymbol,
        side: req.side,
        orderType: req.orderType,
        volume: req.volume,
        requestedPrice: req.requestedPrice,
        stopLoss: req.stopLoss,
        takeProfit: req.takeProfit,
        deviationPoints: req.deviationPoints,
        positionTicket: req.positionTicket,
        orderTicket: req.orderTicket,
        clientRequestId: req.idempotencyKey,
        expiresAt: req.expiresAt,
        createdAt: req.createdAt,
      });
    }
    return commands;
  }

  public async acknowledgeCommand(
    ea: AuthenticatedEaContext,
    commandId: string,
    dto: EaCommandAckDto,
  ): Promise<EaExecutionRequestDto> {
    const req = await this.eaRepo.findExecutionByCommandId(commandId, ea.accountId);
    if (!req) {
      throw new AppException(ErrorCode.NOT_FOUND, 'EA command not found.', HttpStatus.NOT_FOUND);
    }
    if (
      req.status === EaExecutionStatus.FILLED ||
      req.status === EaExecutionStatus.REJECTED ||
      req.status === EaExecutionStatus.CANCELLED ||
      req.status === EaExecutionStatus.FAILED ||
      req.status === EaExecutionStatus.UNKNOWN
    ) {
      return req;
    }
    if (new Date(req.expiresAt).getTime() <= Date.now()) {
      await this.eaRepo.updateExecutionStatus(req.id, null, {
        status: EaExecutionStatus.UNKNOWN,
        source: 'API',
        message: 'Command expired before acknowledgement; do NOT execute or resend blindly.',
      });
      throw new AppException(
        ErrorCode.CONFLICT,
        'EA command has expired and was marked UNKNOWN pending reconciliation.',
        HttpStatus.CONFLICT,
      );
    }
    // Acknowledgement NEVER implies order fill!
    return this.eaRepo.updateExecutionStatus(req.id, null, {
      status: EaExecutionStatus.ACKNOWLEDGED,
      source: 'EA',
      message: dto.message ?? 'Command received by MT5 EA; awaiting broker execution result.',
      acknowledgedAt: new Date(),
    });
  }

  public async reportCommandResult(
    ea: AuthenticatedEaContext,
    commandId: string,
    dto: EaCommandResultDto,
    correlationId: string,
  ): Promise<EaExecutionRequestDto> {
    const req = await this.eaRepo.findExecutionByCommandId(commandId, ea.accountId);
    if (!req) {
      throw new AppException(ErrorCode.NOT_FOUND, 'EA command not found.', HttpStatus.NOT_FOUND);
    }

    // Never falsely report FILLED without broker retcode or ticket confirmation.
    let nextStatus = dto.status as EaExecutionStatus;
    let message = dto.brokerMessage ?? null;
    if (
      nextStatus === EaExecutionStatus.FILLED &&
      !dto.orderTicket &&
      !dto.dealTicket &&
      !dto.positionTicket
    ) {
      nextStatus = EaExecutionStatus.UNKNOWN;
      message = 'EA reported FILLED without broker order/deal/position ticket; marked UNKNOWN pending reconciliation.';
    }

    const updated = await this.eaRepo.updateExecutionStatus(req.id, null, {
      status: nextStatus,
      source: 'EA_RESULT',
      message: message ?? `Broker retcode=${dto.brokerRetcode ?? 'N/A'}`,
      payloadJson: dto.brokerState ?? null,
      orderTicket: dto.orderTicket !== undefined ? dto.orderTicket : req.orderTicket,
      dealTicket: dto.dealTicket !== undefined ? dto.dealTicket : req.dealTicket,
      positionTicket: dto.positionTicket !== undefined ? dto.positionTicket : req.positionTicket,
      remainingVolume: dto.remainingVolume !== undefined ? dto.remainingVolume : req.remainingVolume,
      executionPrice: dto.executionPrice !== undefined ? dto.executionPrice : req.executionPrice,
      brokerRetcode: dto.brokerRetcode ?? null,
      brokerMessage: message,
      executedAt: new Date(),
    });

    await this.audit.log({
      actorUserId: ea.userId,
      action: 'EA_EXECUTION_UPDATED',
      resourceType: 'EA_EXECUTION_REQUEST',
      resourceId: updated.id,
      targetUserId: ea.userId,
      outcome:
        nextStatus === EaExecutionStatus.REJECTED || nextStatus === EaExecutionStatus.FAILED
          ? AuditOutcome.FAILURE
          : AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        commandId,
        status: nextStatus,
        brokerRetcode: dto.brokerRetcode ?? null,
        isDemo: true,
      },
    });

    await this.accounts.publishEvent({
      type: 'account:updated',
      accountId: ea.accountId,
      userId: ea.userId,
      isSimulated: false,
    });

    return updated;
  }

  public async handleEaDisconnect(ea: AuthenticatedEaContext): Promise<{ disconnected: true }> {
    await this.eaRepo.upsertConnection({
      brokerAccountId: ea.accountId,
      connectionMethod: AccountConnectionMethod.EA_BRIDGE,
      canonicalSymbol: 'XAUUSD',
      connected: false,
      lastError: 'EA reported disconnect.',
    });
    return { disconnected: true };
  }

  public async getConnectionStatus(
    principal: AuthenticatedPrincipal,
    accountId: string,
  ): Promise<AccountConnectionDto | null> {
    await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const conn = await this.eaRepo.getConnection(accountId);
    if (!conn) return null;
    const isFresh =
      conn.connected &&
      conn.lastHeartbeatAt !== null &&
      Date.now() - new Date(conn.lastHeartbeatAt).getTime() <= this.config.eaHeartbeatStaleMs;
    return { ...conn, connected: isFresh };
  }

  public async revokeEaCredentials(
    principal: AuthenticatedPrincipal,
    accountId: string,
    correlationId: string,
  ): Promise<{ revokedCount: number }> {
    const acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const revokedCount = await this.eaRepo.revokeTokensForAccount(acc.id, principal.userId);
    await this.eaRepo.upsertConnection({
      brokerAccountId: acc.id,
      connectionMethod: AccountConnectionMethod.EA_BRIDGE,
      canonicalSymbol: 'XAUUSD',
      connected: false,
      demoExecutionAuthorized: false,
      lastError: 'EA credentials revoked by owner.',
    });
    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'EA_TOKEN_REVOKED',
      resourceType: 'BROKER_ACCOUNT',
      resourceId: acc.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { revokedCount },
    });
    return { revokedCount };
  }

  public async setDemoExecutionAuthorization(
    admin: AuthenticatedPrincipal,
    accountId: string,
    authorized: boolean,
    reason: string | undefined,
    correlationId: string,
  ): Promise<AccountConnectionDto> {
    const conn = await this.eaRepo.getConnection(accountId);
    if (!conn) {
      throw new AppException(ErrorCode.NOT_FOUND, 'EA connection not found.', HttpStatus.NOT_FOUND);
    }
    if (authorized && conn.mt5TradeMode !== Mt5AccountMode.DEMO) {
      throw new AppException(
        ErrorCode.LIVE_TRADING_BLOCKED,
        'Cannot authorize non-DEMO account for EA Demo execution.',
        HttpStatus.FORBIDDEN,
      );
    }
    const updated = await this.eaRepo.upsertConnection({
      brokerAccountId: accountId,
      connectionMethod: conn.connectionMethod,
      canonicalSymbol: 'XAUUSD',
      demoExecutionAuthorized: authorized,
    });
    await this.audit.log({
      actorUserId: admin.userId,
      actorRole: admin.roles.join(','),
      action: 'EA_DEMO_AUTH_CHANGED',
      resourceType: 'BROKER_ACCOUNT',
      resourceId: accountId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { authorized, reason: reason ?? null },
    });
    return updated;
  }

  public async getOrInitRiskLimits(accountId: string): Promise<TradingRiskLimitDto> {
    const existing = await this.eaRepo.getRiskLimit(accountId);
    if (existing) return existing;
    return this.eaRepo.upsertRiskLimit(accountId, {
      defaultVolume: new Decimal(this.config.tradingDefaultLot).toFixed(2),
      maxVolume: new Decimal(this.config.tradingMaxLotDefault).toFixed(2),
      maxOpenPositions: this.config.tradingMaxPositionsDefault,
      maxPendingOrders: this.config.tradingMaxPendingOrdersDefault,
      requireStopLoss: this.config.tradingRequireStopLoss,
      requireTakeProfit: this.config.tradingRequireTakeProfit,
      maxDeviationPoints: 30,
      perAccountEmergencyStop: false,
      perAccountStopReason: null,
    });
  }

  public async updateRiskLimits(
    principal: AuthenticatedPrincipal,
    accountId: string,
    dto: UpdateTradingRiskLimitDto,
    correlationId: string,
  ): Promise<TradingRiskLimitDto> {
    await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const current = await this.getOrInitRiskLimits(accountId);
    const hardMaxLot = new Decimal(this.config.tradingMaxLotDefault);
    const requestedMaxLot = dto.maxVolume ? new Decimal(dto.maxVolume) : new Decimal(current.maxVolume);
    if (requestedMaxLot.gt(hardMaxLot)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Risk maxVolume cannot exceed server hard limit (${hardMaxLot.toFixed(2)} lot).`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const updated = await this.eaRepo.upsertRiskLimit(accountId, {
      ...(dto.defaultVolume !== undefined ? { defaultVolume: dto.defaultVolume } : {}),
      ...(dto.maxVolume !== undefined ? { maxVolume: dto.maxVolume } : {}),
      ...(dto.maxOpenPositions !== undefined ? { maxOpenPositions: dto.maxOpenPositions } : {}),
      ...(dto.maxPendingOrders !== undefined ? { maxPendingOrders: dto.maxPendingOrders } : {}),
      ...(dto.requireStopLoss !== undefined ? { requireStopLoss: dto.requireStopLoss } : {}),
      ...(dto.requireTakeProfit !== undefined ? { requireTakeProfit: dto.requireTakeProfit } : {}),
      ...(dto.maxDeviationPoints !== undefined ? { maxDeviationPoints: dto.maxDeviationPoints } : {}),
      ...(dto.perAccountEmergencyStop !== undefined
        ? { perAccountEmergencyStop: dto.perAccountEmergencyStop }
        : {}),
      ...(dto.perAccountStopReason !== undefined
        ? { perAccountStopReason: dto.perAccountStopReason }
        : {}),
      updatedById: principal.userId,
    });

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'EA_RISK_LIMITS_UPDATED',
      resourceType: 'BROKER_ACCOUNT',
      resourceId: accountId,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        maxVolume: updated.maxVolume,
        requireStopLoss: updated.requireStopLoss,
        perAccountEmergencyStop: updated.perAccountEmergencyStop,
      },
    });
    return updated;
  }

  public async listExecutions(
    principal: AuthenticatedPrincipal,
    accountId: string,
    limit = 30,
  ): Promise<EaExecutionRequestDto[]> {
    await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    return this.eaRepo.listExecutionsForAccount(accountId, principal.userId, Math.min(limit, 100));
  }

  public async getPendingOrders(
    principal: AuthenticatedPrincipal,
    accountId: string,
  ): Promise<PendingOrderDto[]> {
    await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    return this.eaRepo.getPendingOrders(accountId, principal.userId);
  }

  public async queueMarketOrder(
    principal: AuthenticatedPrincipal,
    input: MarketOrderCommandInput,
    confirm: boolean,
  ): Promise<EaExecutionRequestDto> {
    this.assertConfirmed(confirm);
    const existing = await this.eaRepo.findExecutionByIdempotency(
      input.userId,
      input.accountId,
      input.idempotencyKey,
    );
    if (existing) return existing;

    const { acc, conn, riskLimit, spec } = await this.assertEligibleForDemoExecution(
      principal,
      input.accountId,
      input.correlationId,
    );
    const openPositions = await this.accountRepo.getOpenPositions(acc.id, acc.userId);

    const validated = this.validator.validateMarketOrder({
      side: input.side,
      volume: input.volume,
      stopLoss: input.stopLoss,
      takeProfit: input.takeProfit,
      spec,
      riskLimit,
      openPositionCount: openPositions.length,
      freeMargin: acc.lastFreeMargin,
    });

    return this.dispatchWithAccountLock({
      userId: principal.userId,
      account: acc,
      conn,
      commandType: EaCommandType.OPEN_MARKET,
      side: input.side,
      orderType: null,
      volume: validated.volume,
      remainingVolume: validated.volume,
      requestedPrice: null,
      stopLoss: validated.stopLoss,
      takeProfit: validated.takeProfit,
      deviationPoints: Math.min(input.deviationPoints ?? riskLimit.maxDeviationPoints, riskLimit.maxDeviationPoints),
      positionTicket: null,
      orderTicket: null,
      idempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId,
    });
  }

  public async queuePendingOrder(
    principal: AuthenticatedPrincipal,
    input: PendingOrderCommandInput,
    confirm: boolean,
  ): Promise<EaExecutionRequestDto> {
    this.assertConfirmed(confirm);
    const existing = await this.eaRepo.findExecutionByIdempotency(
      input.userId,
      input.accountId,
      input.idempotencyKey,
    );
    if (existing) return existing;

    const { acc, conn, riskLimit, spec } = await this.assertEligibleForDemoExecution(
      principal,
      input.accountId,
      input.correlationId,
    );
    const pending = await this.eaRepo.getPendingOrders(acc.id, acc.userId);
    const validated = this.validator.validatePendingOrder({
      orderType: input.orderType,
      volume: input.volume,
      price: input.price,
      stopLoss: input.stopLoss,
      takeProfit: input.takeProfit,
      spec,
      riskLimit,
      pendingOrderCount: pending.length,
    });

    const side = input.orderType.startsWith('BUY') ? PositionSide.BUY : PositionSide.SELL;
    return this.dispatchWithAccountLock({
      userId: principal.userId,
      account: acc,
      conn,
      commandType: EaCommandType.PLACE_PENDING,
      side,
      orderType: input.orderType,
      volume: validated.volume,
      remainingVolume: validated.volume,
      requestedPrice: validated.requestedPrice,
      stopLoss: validated.stopLoss,
      takeProfit: validated.takeProfit,
      deviationPoints: Math.min(input.deviationPoints ?? riskLimit.maxDeviationPoints, riskLimit.maxDeviationPoints),
      positionTicket: null,
      orderTicket: null,
      idempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId,
    });
  }

  public async queueModifyPosition(
    principal: AuthenticatedPrincipal,
    input: ModifyPositionInput,
    confirm: boolean,
  ): Promise<EaExecutionRequestDto> {
    this.assertConfirmed(confirm);
    const existing = await this.eaRepo.findExecutionByIdempotency(
      input.userId,
      input.accountId,
      input.idempotencyKey,
    );
    if (existing) return existing;

    const { acc, conn, riskLimit, spec } = await this.assertEligibleForDemoExecution(
      principal,
      input.accountId,
      input.correlationId,
    );
    const positions = await this.accountRepo.getOpenPositions(acc.id, acc.userId);
    const target = positions.find((p) => p.positionTicket === input.positionTicket);
    if (!target) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Open position ticket not found.', HttpStatus.NOT_FOUND);
    }

    const entryRef =
      target.side === PositionSide.BUY ? new Decimal(spec.bid) : new Decimal(spec.ask);
    const { stopLoss, takeProfit } = this.validator.validateSlTp({
      side: target.side,
      entryRef,
      stopLossRaw: input.stopLoss,
      takeProfitRaw: input.takeProfit,
      spec,
      requireSl: false,
      requireTp: false,
    });

    return this.dispatchWithAccountLock({
      userId: principal.userId,
      account: acc,
      conn,
      commandType: EaCommandType.MODIFY_POSITION,
      side: target.side,
      orderType: null,
      volume: null,
      remainingVolume: null,
      requestedPrice: null,
      stopLoss,
      takeProfit,
      deviationPoints: riskLimit.maxDeviationPoints,
      positionTicket: target.positionTicket,
      orderTicket: null,
      idempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId,
    });
  }

  public async queueClosePosition(
    principal: AuthenticatedPrincipal,
    input: ClosePositionInput,
    isPartial: boolean,
    confirm: boolean,
  ): Promise<EaExecutionRequestDto> {
    this.assertConfirmed(confirm);
    const existing = await this.eaRepo.findExecutionByIdempotency(
      input.userId,
      input.accountId,
      input.idempotencyKey,
    );
    if (existing) return existing;

    const { acc, conn, riskLimit, spec } = await this.assertEligibleForDemoExecution(
      principal,
      input.accountId,
      input.correlationId,
    );
    const positions = await this.accountRepo.getOpenPositions(acc.id, acc.userId);
    const target = positions.find((p) => p.positionTicket === input.positionTicket);
    if (!target) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Open position ticket not found.', HttpStatus.NOT_FOUND);
    }

    let closeVol = target.volume;
    if (isPartial) {
      if (!input.volume) {
        throw new AppException(
          ErrorCode.INVALID_VOLUME,
          'Volume is required for partial close.',
          HttpStatus.BAD_REQUEST,
        );
      }
      closeVol = this.validator.validateVolume(input.volume, spec, riskLimit, {
        maxPositionVolume: target.volume,
      });
    }

    return this.dispatchWithAccountLock({
      userId: principal.userId,
      account: acc,
      conn,
      commandType: isPartial ? EaCommandType.PARTIAL_CLOSE_POSITION : EaCommandType.CLOSE_POSITION,
      side: target.side,
      orderType: null,
      volume: closeVol,
      remainingVolume: isPartial
        ? new Decimal(target.volume).minus(closeVol).toFixed(2)
        : '0.00',
      requestedPrice: null,
      stopLoss: null,
      takeProfit: null,
      deviationPoints: riskLimit.maxDeviationPoints,
      positionTicket: target.positionTicket,
      orderTicket: null,
      idempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId,
    });
  }

  public async queueCancelPending(
    principal: AuthenticatedPrincipal,
    accountId: string,
    orderTicket: string,
    idempotencyKey: string,
    correlationId: string,
    confirm: boolean,
  ): Promise<EaExecutionRequestDto> {
    this.assertConfirmed(confirm);
    const existing = await this.eaRepo.findExecutionByIdempotency(
      principal.userId,
      accountId,
      idempotencyKey,
    );
    if (existing) return existing;

    const { acc, conn, riskLimit } = await this.assertEligibleForDemoExecution(
      principal,
      accountId,
      correlationId,
    );
    const pending = await this.eaRepo.getPendingOrders(acc.id, acc.userId);
    const target = pending.find((o) => o.orderTicket === orderTicket);
    if (!target) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Pending order ticket not found.', HttpStatus.NOT_FOUND);
    }

    return this.dispatchWithAccountLock({
      userId: principal.userId,
      account: acc,
      conn,
      commandType: EaCommandType.CANCEL_PENDING,
      side: null,
      orderType: target.orderType,
      volume: target.volume,
      remainingVolume: null,
      requestedPrice: target.price,
      stopLoss: target.stopLoss,
      takeProfit: target.takeProfit,
      deviationPoints: riskLimit.maxDeviationPoints,
      positionTicket: null,
      orderTicket: target.orderTicket,
      idempotencyKey,
      correlationId,
    });
  }

  public async queueModifyPending(
    principal: AuthenticatedPrincipal,
    input: ModifyPendingOrderInput,
    confirm: boolean,
  ): Promise<EaExecutionRequestDto> {
    this.assertConfirmed(confirm);
    const existing = await this.eaRepo.findExecutionByIdempotency(
      input.userId,
      input.accountId,
      input.idempotencyKey,
    );
    if (existing) return existing;

    const { acc, conn, riskLimit, spec } = await this.assertEligibleForDemoExecution(
      principal,
      input.accountId,
      input.correlationId,
    );
    const pending = await this.eaRepo.getPendingOrders(acc.id, acc.userId);
    const target = pending.find((o) => o.orderTicket === input.orderTicket);
    if (!target) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Pending order ticket not found.', HttpStatus.NOT_FOUND);
    }

    const reqPrice = input.price
      ? this.validator.normalizePrice(input.price, spec, 'price').toFixed(spec.digits)
      : target.price;
    const side = target.orderType.startsWith('BUY') ? PositionSide.BUY : PositionSide.SELL;
    const { stopLoss, takeProfit } = this.validator.validateSlTp({
      side,
      entryRef: new Decimal(reqPrice),
      stopLossRaw: input.stopLoss !== undefined ? input.stopLoss : target.stopLoss,
      takeProfitRaw: input.takeProfit !== undefined ? input.takeProfit : target.takeProfit,
      spec,
      requireSl: false,
      requireTp: false,
    });

    return this.dispatchWithAccountLock({
      userId: principal.userId,
      account: acc,
      conn,
      commandType: EaCommandType.MODIFY_PENDING,
      side,
      orderType: target.orderType,
      volume: target.volume,
      remainingVolume: null,
      requestedPrice: reqPrice,
      stopLoss,
      takeProfit,
      deviationPoints: riskLimit.maxDeviationPoints,
      positionTicket: null,
      orderTicket: target.orderTicket,
      idempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId,
    });
  }

  public async reconcileExecution(
    principal: AuthenticatedPrincipal,
    accountId: string,
    requestId: string,
    correlationId: string,
  ): Promise<EaExecutionRequestDto> {
    const acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const req = await this.eaRepo.findExecutionByIdForUser(requestId, acc.id, principal.userId);
    if (!req) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Execution request not found.', HttpStatus.NOT_FOUND);
    }
    if (
      req.status !== EaExecutionStatus.UNKNOWN &&
      req.status !== EaExecutionStatus.SENT &&
      req.status !== EaExecutionStatus.ACKNOWLEDGED
    ) {
      return req;
    }

    const [positions, pending] = await Promise.all([
      this.accountRepo.getOpenPositions(acc.id, acc.userId),
      this.eaRepo.getPendingOrders(acc.id, acc.userId),
    ]);

    const matchedPos = req.positionTicket
      ? positions.find((p) => p.positionTicket === req.positionTicket)
      : positions.find((p) => p.comment?.includes(req.eaCommandId.slice(0, 12)));
    const matchedPending = req.orderTicket
      ? pending.find((o) => o.orderTicket === req.orderTicket)
      : pending.find((o) => o.comment?.includes(req.eaCommandId.slice(0, 12)));

    let resolvedStatus = EaExecutionStatus.UNKNOWN;
    let message = 'Broker state does not yet confirm execution; do NOT blindly retry.';
    if (req.commandType === EaCommandType.OPEN_MARKET && matchedPos) {
      resolvedStatus = EaExecutionStatus.FILLED;
      message = `Reconciled via synced position ticket ${matchedPos.positionTicket}.`;
    } else if (req.commandType === EaCommandType.CLOSE_POSITION && req.positionTicket && !matchedPos) {
      resolvedStatus = EaExecutionStatus.FILLED;
      message = 'Reconciled: target position ticket is no longer open.';
    } else if (req.commandType === EaCommandType.PLACE_PENDING && matchedPending) {
      resolvedStatus = EaExecutionStatus.ACCEPTED;
      message = `Reconciled via synced pending order ${matchedPending.orderTicket}.`;
    } else if (req.commandType === EaCommandType.CANCEL_PENDING && req.orderTicket && !matchedPending) {
      resolvedStatus = EaExecutionStatus.CANCELLED;
      message = 'Reconciled: pending order ticket is no longer active.';
    }

    const updated = await this.eaRepo.updateExecutionStatus(req.id, null, {
      status: resolvedStatus,
      source: 'RECONCILE',
      message,
      positionTicket: matchedPos?.positionTicket ?? req.positionTicket,
      orderTicket: matchedPending?.orderTicket ?? req.orderTicket,
      reconciledAt: new Date(),
    });

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'EA_EXECUTION_RECONCILED',
      resourceType: 'EA_EXECUTION_REQUEST',
      resourceId: req.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { resolvedStatus },
    });

    return updated;
  }

  /**
   * Independent 14-point server-side Demo-only eligibility gate.
   * Never bypassed by client flags or single env variables.
   */
  public async assertEligibleForDemoExecution(
    principal: AuthenticatedPrincipal,
    accountId: string,
    correlationId: string,
  ) {
    // 1. Authenticated user
    if (!principal?.userId) {
      throw new AppException(ErrorCode.UNAUTHORIZED, 'Authentication required.', HttpStatus.UNAUTHORIZED);
    }

    // 10a. Explicit EA Demo execution permission (never granted blindly to standard USER)
    if (
      !Array.isArray(principal.permissions) ||
      !principal.permissions.includes('trading:execute:ea-demo')
    ) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'You do not have trading:execute:ea-demo permission.',
        HttpStatus.FORBIDDEN,
      );
    }

    // 13a. Global safety config permits DEMO EA execution while LIVE stays strictly false
    if (
      !this.config.eaConnectorEnabled ||
      !this.config.eaDemoOnly ||
      !this.config.eaDemoTradingEnabled ||
      !this.config.xauusdTradingEnabled
    ) {
      throw new AppException(
        ErrorCode.TRADING_DISABLED,
        'EA Demo trading is disabled by server safety configuration.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    // 13b. Durable global emergency stop must be inactive
    const emergency = await this.emergencyStop.getAuthoritativeState();
    if (emergency.active) {
      throw new AppException(
        ErrorCode.TRADING_DISABLED,
        `Emergency stop is ACTIVE: ${emergency.reason ?? 'halted by administrator'}.`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    // 2. Ownership check (404 on non-owned)
    const acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);

    // 3. Linked to EA_BRIDGE (never singleton METARPC / LIVE)
    if (acc.provider !== MarketDataProviderType.EA_BRIDGE) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Execution is only supported on EA_BRIDGE DEMO accounts.',
        HttpStatus.FORBIDDEN,
      );
    }

    // 14a. Account not suspended/disabled
    if (acc.status === BrokerAccountStatus.DISABLED || acc.deletedAt !== null) {
      throw new AppException(
        ErrorCode.TRADING_DISABLED,
        'This account is disabled.',
        HttpStatus.FORBIDDEN,
      );
    }

    // 4 & 6. Connection verified & DEMO mode verified
    const conn = await this.eaRepo.getConnection(acc.id);
    if (!conn || conn.connectionMethod !== AccountConnectionMethod.EA_BRIDGE) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'No active EA connection is registered for this account.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    this.validator.assertVerifiedDemoMode(conn.mt5TradeMode, acc.accountType);
    if (!conn.demoVerifiedAt) {
      throw new AppException(
        ErrorCode.LIVE_TRADING_BLOCKED,
        'MT5 account DEMO verification timestamp is missing.',
        HttpStatus.FORBIDDEN,
      );
    }

    // 8. Strictly XAUUSD symbol mapping present
    this.validator.assertCanonicalXauusd(conn.canonicalSymbol);
    if (!conn.brokerSymbol || !conn.symbolSpec) {
      throw new AppException(
        ErrorCode.STALE_ACCOUNT_DATA,
        'XAUUSD broker symbol specification has not been reported by EA yet.',
        HttpStatus.CONFLICT,
      );
    }

    // 9. Connected and fresh heartbeat
    const isFresh =
      conn.connected &&
      conn.lastHeartbeatAt !== null &&
      Date.now() - new Date(conn.lastHeartbeatAt).getTime() <= this.config.eaHeartbeatStaleMs;
    if (!isFresh) {
      throw new AppException(
        ErrorCode.FEED_DISCONNECTED,
        'MT5 EA heartbeat is offline or stale.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    // 10b. Explicit per-account Demo execution authorization
    if (!conn.demoExecutionAuthorized) {
      await this.audit.log({
        actorUserId: principal.userId,
        actorRole: principal.roles.join(','),
        action: 'TRADE_ACTION_BLOCKED_SAFETY',
        resourceType: 'BROKER_ACCOUNT',
        resourceId: acc.id,
        outcome: AuditOutcome.DENIED,
        correlationId,
        metadata: { reason: 'ACCOUNT_DEMO_EXEC_NOT_AUTHORIZED' },
      });
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'EA Demo execution is not yet authorized on this account.',
        HttpStatus.FORBIDDEN,
      );
    }

    // 14b. Per-account emergency stop check
    const riskLimit = await this.getOrInitRiskLimits(acc.id);
    if (riskLimit.perAccountEmergencyStop) {
      throw new AppException(
        ErrorCode.TRADING_DISABLED,
        `Account emergency stop is ACTIVE: ${riskLimit.perAccountStopReason ?? 'paused by owner'}.`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return { acc, conn, riskLimit, spec: conn.symbolSpec };
  }

  private async dispatchWithAccountLock(params: {
    userId: string;
    account: BrokerAccountRecord;
    conn: AccountConnectionDto;
    commandType: EaCommandType;
    side: PositionSide | null;
    orderType: EaExecutionRequestDto['orderType'];
    volume: string | null;
    remainingVolume: string | null;
    requestedPrice: string | null;
    stopLoss: string | null;
    takeProfit: string | null;
    deviationPoints: number;
    positionTicket: string | null;
    orderTicket: string | null;
    idempotencyKey: string;
    correlationId: string;
  }): Promise<EaExecutionRequestDto> {
    const ownerToken = randomUUID();
    const commandId = randomUUID();
    const locked = await this.eaRepo.acquireExecutionLock(
      params.account.id,
      ownerToken,
      commandId,
      this.config.tradingExecutionLockTtlSec,
    );
    if (!locked) {
      throw new AppException(
        ErrorCode.CONFLICT,
        'Another trading command is currently executing on this MT5 account. Please wait.',
        HttpStatus.CONFLICT,
      );
    }

    try {
      const expiresAt = new Date(Date.now() + COMMAND_TTL_SEC * 1000);
      const created = await this.eaRepo.createExecutionRequest({
        eaCommandId: commandId,
        userId: params.userId,
        brokerAccountId: params.account.id,
        idempotencyKey: params.idempotencyKey,
        commandType: params.commandType,
        canonicalSymbol: 'XAUUSD',
        brokerSymbol: params.conn.brokerSymbol ?? 'XAUUSD',
        side: params.side,
        orderType: params.orderType,
        volume: params.volume,
        remainingVolume: params.remainingVolume,
        requestedPrice: params.requestedPrice,
        stopLoss: params.stopLoss,
        takeProfit: params.takeProfit,
        deviationPoints: params.deviationPoints,
        positionTicket: params.positionTicket,
        orderTicket: params.orderTicket,
        status: EaExecutionStatus.QUEUED,
        isDemo: true,
        verifiedDemoAt: new Date(params.conn.demoVerifiedAt!),
        expiresAt,
        correlationId: params.correlationId,
      });

      await this.audit.log({
        actorUserId: params.userId,
        action: 'EA_EXECUTION_REQUESTED',
        resourceType: 'EA_EXECUTION_REQUEST',
        resourceId: created.id,
        targetUserId: params.userId,
        outcome: AuditOutcome.SUCCESS,
        correlationId: params.correlationId,
        metadata: {
          accountId: params.account.id,
          commandId,
          commandType: params.commandType,
          brokerSymbol: created.brokerSymbol,
          volume: created.volume,
          isDemo: true,
        },
      });

      await this.accounts.publishEvent({
        type: 'account:updated',
        accountId: params.account.id,
        userId: params.userId,
        isSimulated: false,
      });

      return created;
    } finally {
      await this.eaRepo.releaseExecutionLock(params.account.id, ownerToken);
    }
  }

  private async assertMatchingEaAccount(
    ea: AuthenticatedEaContext,
    login: string,
    server: string,
  ): Promise<BrokerAccountRecord> {
    const acc = await this.accountRepo.findByIdForUser(ea.accountId, ea.userId);
    if (!acc || acc.deletedAt !== null) {
      throw new AppException(ErrorCode.UNAUTHORIZED, 'Linked account not found.', HttpStatus.UNAUTHORIZED);
    }
    if (acc.accountLogin !== login.trim()) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'EA account login does not match linked account.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (acc.brokerServerCode.toUpperCase() !== server.trim().toUpperCase()) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'EA broker server does not match linked account.',
        HttpStatus.FORBIDDEN,
      );
    }
    return acc;
  }

  private assertEaConnectorEnabled(): void {
    if (!this.config.eaConnectorEnabled) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'EA Bridge connector is disabled on this server.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  private assertConfirmed(confirm: boolean): void {
    if (confirm !== true) {
      throw new AppException(
        ErrorCode.INVALID_PREVIEW,
        'Explicit user confirmation (confirm: true) is required before submitting a Demo order.',
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}
