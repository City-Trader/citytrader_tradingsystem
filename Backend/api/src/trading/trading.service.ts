import {
  AuditOutcome,
  ErrorCode,
  PositionSide,
  TradeActionDto,
  TradeActionItemStatus,
  TradeActionStatus,
  TradeActionType,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import Decimal from 'decimal.js';
import { AccountsService } from '../accounts/accounts.service';
import {
  BROKER_ACCOUNT_REPOSITORY,
  BrokerAccountRepository,
  PositionSnapshotRecord,
} from '../accounts/broker-account-repository.interface';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import {
  ExecutionOutcome,
  TRADING_ACCOUNT_PROVIDER,
  TradingAccountProvider,
} from '../broker/interfaces/trading-account-provider.interface';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { SymbolsService } from '../symbols/symbols.service';
import { BulkActionConfirmDto, BulkActionPreviewDto } from './dto/trading.dto';
import {
  CreateTradeActionItemInput,
  TRADE_ACTION_REPOSITORY,
  TradeActionRepository,
} from './trade-action-repository.interface';
import { TradeSafetyService } from './trade-safety.service';
import { TradeValidationService } from './trade-validation.service';

@Injectable()
export class TradingService {
  private readonly logger = new Logger(TradingService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly accounts: AccountsService,
    @Inject(BROKER_ACCOUNT_REPOSITORY) private readonly accountRepo: BrokerAccountRepository,
    @Inject(TRADE_ACTION_REPOSITORY) private readonly actionRepo: TradeActionRepository,
    @Inject(TRADING_ACCOUNT_PROVIDER) private readonly provider: TradingAccountProvider,
    private readonly symbolsService: SymbolsService,
    private readonly safety: TradeSafetyService,
    private readonly validator: TradeValidationService,
    private readonly audit: AuditService,
  ) {}

  public async previewBulkAction(
    principal: AuthenticatedPrincipal,
    accountId: string,
    dto: BulkActionPreviewDto,
    correlationId: string,
  ): Promise<TradeActionDto> {
    const acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);

    // Idempotency shortcut: return existing preview/action if caller repeats the same key.
    const existingByIdem = await this.actionRepo.findByIdempotencyKeyForUser(
      dto.idempotencyKey,
      acc.id,
      principal.userId,
    );
    if (existingByIdem) {
      return existingByIdem;
    }

    try {
      await this.safety.assertCanExecuteAsync(acc);
    } catch (err) {
      await this.audit.log({
        actorUserId: principal.userId,
        actorRole: principal.roles.join(','),
        action: 'TRADE_ACTION_BLOCKED_SAFETY',
        resourceType: 'BROKER_ACCOUNT',
        resourceId: acc.id,
        targetUserId: principal.userId,
        outcome: AuditOutcome.DENIED,
        correlationId,
        metadata: { actionType: dto.actionType, isSimulated: acc.isSimulated, accountType: acc.accountType },
      });
      throw err;
    }

    // Refresh account & open positions before building preview.
    await this.accounts.syncAccount(principal, acc.id, correlationId);
    const positions = await this.accountRepo.getOpenPositions(acc.id, principal.userId);
    const quoteHint = this.accounts.getQuoteHint();
    const quoteTimeMsc = quoteHint?.timeMsc ?? null;

    if (this.validator.isDataStale(quoteTimeMsc, this.config.tradingMaxDataAgeMs)) {
      throw new AppException(
        ErrorCode.STALE_ACCOUNT_DATA,
        'Market quote data is stale. Refusing to generate bulk trade preview.',
        HttpStatus.CONFLICT,
      );
    }

    const candidates = this.filterCandidates(positions, dto);
    const warnings: string[] = [
      'SIMULATED MOCK PREVIEW — no live Lirunex MT5 order will be placed.',
    ];
    if (candidates.length === 0) {
      throw new AppException(
        ErrorCode.NO_ELIGIBLE_POSITIONS,
        `No open positions match '${dto.actionType}' criteria.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const modMap = new Map((dto.modifications ?? []).map((m) => [m.positionTicket, m]));
    const items: CreateTradeActionItemInput[] = [];
    let eligibleCount = 0;
    let skippedCount = 0;

    for (const pos of candidates) {
      const spec = await this.symbolsService.getSymbolOrThrow(pos.symbol);
      const bid = quoteHint?.bid ?? Number(pos.currentPrice);
      const ask = quoteHint?.ask ?? Number(pos.currentPrice) + Number(spec.point) * Number(spec.defaultSpreadPoints || 30);

      if (
        dto.actionType === TradeActionType.CLOSE_SELECTED ||
        dto.actionType === TradeActionType.CLOSE_PROFIT_ONLY ||
        dto.actionType === TradeActionType.CLOSE_ALL
      ) {
        const mod = modMap.get(pos.positionTicket);
        const volCheck = this.validator.validateCloseVolume({
          requestedVolume: mod?.volume,
          positionVolume: pos.volume,
          spec,
        });
        if (!volCheck.valid) {
          skippedCount += 1;
          items.push({
            positionTicket: pos.positionTicket,
            symbol: pos.symbol,
            side: pos.side,
            previousStopLoss: pos.stopLoss,
            previousTakeProfit: pos.takeProfit,
            requestedStopLoss: null,
            requestedTakeProfit: null,
            requestedVolume: volCheck.normalizedVolume,
            status: TradeActionItemStatus.SKIPPED,
            errorCode: ErrorCode.INVALID_VOLUME,
            brokerMessage: volCheck.error ?? 'Invalid close volume.',
            validationErrors: volCheck.error ? [volCheck.error] : undefined,
            skipReason: volCheck.error ?? 'Invalid close volume.',
          });
          continue;
        }
        eligibleCount += 1;
        items.push({
          positionTicket: pos.positionTicket,
          symbol: pos.symbol,
          side: pos.side,
          previousStopLoss: pos.stopLoss,
          previousTakeProfit: pos.takeProfit,
          requestedStopLoss: null,
          requestedTakeProfit: null,
          requestedVolume: volCheck.normalizedVolume,
          status: TradeActionItemStatus.PENDING,
        });
        continue;
      }

      let targetSl: number | null | undefined = dto.stopLoss;
      let targetTp: number | null | undefined = dto.takeProfit;
      if (dto.actionType === TradeActionType.MODIFY_SELECTED) {
        const mod = modMap.get(pos.positionTicket);
        targetSl = mod?.stopLoss !== undefined ? mod.stopLoss : dto.stopLoss;
        targetTp = mod?.takeProfit !== undefined ? mod.takeProfit : dto.takeProfit;
      } else if (dto.actionType === TradeActionType.AUTO_BREAKEVEN_TP1) {
        const profit = new Decimal(pos.profit);
        if (profit.lte(0)) {
          skippedCount += 1;
          items.push({
            positionTicket: pos.positionTicket,
            symbol: pos.symbol,
            side: pos.side,
            previousStopLoss: pos.stopLoss,
            previousTakeProfit: pos.takeProfit,
            requestedStopLoss: null,
            requestedTakeProfit: pos.takeProfit,
            requestedVolume: null,
            status: TradeActionItemStatus.SKIPPED,
            brokerMessage: 'Position is not in floating profit; skipped for breakeven preview.',
            skipReason: 'Position is not in floating profit; skipped for breakeven preview.',
          });
          continue;
        }
        targetSl = this.validator.computeBreakevenStop({
          side: pos.side,
          openPrice: pos.openPrice,
          offsetPoints: dto.breakevenOffsetPoints ?? 0,
          spec,
        });
        targetTp = undefined;
      }

      const check = this.validator.validateStops({
        side: pos.side,
        currentBid: bid,
        currentAsk: ask,
        stopLoss: targetSl,
        takeProfit: targetTp,
        existingStopLoss: pos.stopLoss,
        existingTakeProfit: pos.takeProfit,
        spec,
      });

      if (!check.valid) {
        skippedCount += 1;
        const msg = check.errors.join(' ');
        items.push({
          positionTicket: pos.positionTicket,
          symbol: pos.symbol,
          side: pos.side,
          previousStopLoss: pos.stopLoss,
          previousTakeProfit: pos.takeProfit,
          requestedStopLoss: check.normalizedSl,
          requestedTakeProfit: check.normalizedTp,
          requestedVolume: null,
          status: TradeActionItemStatus.SKIPPED,
          errorCode: check.errorCode ?? ErrorCode.INVALID_STOPS_LEVEL,
          brokerMessage: msg,
          validationErrors: check.errors,
          skipReason: msg,
        });
        continue;
      }

      eligibleCount += 1;
      items.push({
        positionTicket: pos.positionTicket,
        symbol: pos.symbol,
        side: pos.side,
        previousStopLoss: pos.stopLoss,
        previousTakeProfit: pos.takeProfit,
        requestedStopLoss: check.normalizedSl,
        requestedTakeProfit: check.normalizedTp,
        requestedVolume: null,
        status: TradeActionItemStatus.PENDING,
      });
    }

    if (eligibleCount === 0) {
      warnings.push('No tickets passed broker constraint validation; confirm will execute 0 items.');
    }

    const previewExpiresAt = new Date(Date.now() + this.config.tradingPreviewTtlSec * 1000);
    const created = await this.actionRepo.create({
      userId: principal.userId,
      brokerAccountId: acc.id,
      previewId: randomUUID(),
      idempotencyKey: dto.idempotencyKey,
      actionType: dto.actionType,
      status: TradeActionStatus.PREVIEWED,
      isDemo: true,
      isSimulated: acc.isSimulated,
      requestPayloadJson: {
        actionType: dto.actionType,
        symbol: dto.symbol ?? null,
        stopLoss: dto.stopLoss ?? null,
        takeProfit: dto.takeProfit ?? null,
        positionTickets: dto.positionTickets ?? null,
        breakevenOffsetPoints: dto.breakevenOffsetPoints ?? 0,
      },
      previewSnapshotJson: {
        bid: quoteHint?.bid ?? null,
        ask: quoteHint?.ask ?? null,
        capturedAtUtc: new Date().toISOString(),
        candidateTickets: candidates.map((c) => c.positionTicket),
      },
      summaryJson: {
        totalCandidates: candidates.length,
        eligibleCount,
        skippedCount,
        succeededCount: 0,
        failedCount: 0,
        unknownReconcileCount: 0,
        warnings,
      },
      correlationId,
      previewExpiresAt,
      snapshotQuoteTimeMsc: quoteTimeMsc ? quoteTimeMsc.toString() : null,
      items,
    });

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'TRADE_ACTION_PREVIEWED',
      resourceType: 'TRADE_ACTION',
      resourceId: created.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        accountId: acc.id,
        actionType: created.actionType,
        previewId: created.previewId,
        eligibleCount,
        skippedCount,
        isSimulated: created.isSimulated,
      },
    });

    await this.accounts.publishEvent({
      type: 'account:trade-action',
      accountId: acc.id,
      userId: principal.userId,
      isSimulated: created.isSimulated,
      tradeAction: created,
    });

    return created;
  }

  public async confirmBulkAction(
    principal: AuthenticatedPrincipal,
    accountId: string,
    dto: BulkActionConfirmDto,
    correlationId: string,
  ): Promise<TradeActionDto> {
    if (dto.confirm !== true) {
      throw new AppException(
        ErrorCode.INVALID_PREVIEW,
        'Explicit user confirmation (`confirm: true`) is required before executing a bulk action.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const preview = await this.actionRepo.findByPreviewIdForUser(
      dto.previewId,
      acc.id,
      principal.userId,
    );
    if (!preview) {
      throw new AppException(
        ErrorCode.INVALID_PREVIEW,
        'Trade action preview not found.',
        HttpStatus.NOT_FOUND,
      );
    }

    // Idempotent replay: if already executed/finalized, return stored result without re-executing.
    if (
      preview.status !== TradeActionStatus.PREVIEWED &&
      preview.status !== TradeActionStatus.EXPIRED
    ) {
      return preview;
    }

    if (new Date(preview.previewExpiresAt).getTime() <= Date.now()) {
      await this.actionRepo.transitionStatusAtomic({
        actionId: preview.id,
        userId: principal.userId,
        expectedStatus: TradeActionStatus.PREVIEWED,
        expectedVersion: preview.version,
        nextStatus: TradeActionStatus.EXPIRED,
        errorCode: ErrorCode.PREVIEW_EXPIRED,
        errorMessage: 'Preview expired before confirmation.',
      });
      throw new AppException(
        ErrorCode.PREVIEW_EXPIRED,
        'This preview has expired. Generate a fresh preview before confirming.',
        HttpStatus.CONFLICT,
      );
    }

    // Re-check durable safety gate at confirmation time (kill-switches may have flipped after preview).
    await this.safety.assertCanExecuteAsync(acc);

    // Atomic optimistic lock — prevents two concurrent confirmations from double-executing!
    const claimed = await this.actionRepo.transitionStatusAtomic({
      actionId: preview.id,
      userId: principal.userId,
      expectedStatus: TradeActionStatus.PREVIEWED,
      expectedVersion: preview.version,
      nextStatus: TradeActionStatus.EXECUTING,
      confirmedAt: new Date(),
      executedAt: new Date(),
    });
    if (!claimed) {
      const latest = await this.actionRepo.findByIdForUser(preview.id, acc.id, principal.userId);
      if (latest) return latest;
      throw new AppException(
        ErrorCode.PREVIEW_ALREADY_USED,
        'This preview was already claimed by another request.',
        HttpStatus.CONFLICT,
      );
    }

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'TRADE_ACTION_CONFIRMED',
      resourceType: 'TRADE_ACTION',
      resourceId: claimed.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        accountId: acc.id,
        previewId: claimed.previewId,
        confirmIdempotencyKey: dto.idempotencyKey,
        isSimulated: claimed.isSimulated,
      },
    });

    const credRef = acc.credentialRef ?? `mock://${acc.userId}/${acc.id}`;
    const quoteHint = this.accounts.getQuoteHint();
    const isCloseAction =
      claimed.actionType === TradeActionType.CLOSE_SELECTED ||
      claimed.actionType === TradeActionType.CLOSE_PROFIT_ONLY ||
      claimed.actionType === TradeActionType.CLOSE_ALL;

    let succeededCount = 0;
    let failedCount = 0;
    let unknownReconcileCount = 0;
    let skippedCount = 0;

    const freshPositions = await this.provider.getOpenPositions(credRef, {
      accountLogin: acc.accountLogin,
      currency: acc.currency,
      quoteHint,
    });
    const freshByTicket = new Map(freshPositions.map((p) => [p.positionTicket, p]));

    for (const item of claimed.items) {
      if (item.status === TradeActionItemStatus.SKIPPED) {
        skippedCount += 1;
        continue;
      }

      // Check durable emergency stop IMMEDIATELY before each ticket submission!
      try {
        await this.safety.assertCanExecuteAsync(acc);
      } catch (haltErr) {
        failedCount += 1;
        await this.actionRepo.updateItem(item.id, principal.userId, {
          status: TradeActionItemStatus.FAILED,
          brokerMessage:
            haltErr instanceof Error
              ? haltErr.message
              : 'Halted by emergency execution disable switch.',
          errorCode: ErrorCode.TRADING_DISABLED,
          attemptCount: 0,
          executedAt: new Date(),
        });
        continue;
      }

      // Never add newly opened positions or reverse exposure if ticket closed/changed side since preview.
      const livePos = freshByTicket.get(item.positionTicket);
      if (!livePos || livePos.side !== item.side) {
        failedCount += 1;
        await this.actionRepo.updateItem(item.id, principal.userId, {
          status: TradeActionItemStatus.FAILED,
          brokerMessage: !livePos
            ? 'Position closed before confirmation; skipped to avoid unintended action.'
            : 'Position side changed since preview; re-preview required.',
          errorCode: ErrorCode.STALE_ACCOUNT_DATA,
          attemptCount: 0,
          executedAt: new Date(),
        });
        continue;
      }

      const itemIdemKey = `${claimed.id}:${item.positionTicket}`;
      let outcome: ExecutionOutcome;
      try {
        outcome = isCloseAction
          ? await this.provider.closePosition(
              credRef,
              item.positionTicket,
              item.requestedVolume,
              itemIdemKey,
              { quoteHint },
            )
          : await this.provider.modifyPositionTpSl(
              credRef,
              item.positionTicket,
              item.requestedStopLoss,
              item.requestedTakeProfit,
              itemIdemKey,
              { quoteHint },
            );
      } catch (err) {
        // NEVER blindly retry uncertain trade execution!
        outcome = {
          positionTicket: item.positionTicket,
          status: 'UNKNOWN_RECONCILE',
          message: err instanceof Error ? err.message : 'Ambiguous provider exception.',
        };
      }

      if (outcome.status === 'SUCCEEDED') {
        succeededCount += 1;
        await this.actionRepo.updateItem(item.id, principal.userId, {
          status: TradeActionItemStatus.SUCCEEDED,
          brokerRetcode: outcome.brokerRetcode ?? 10009,
          brokerDealTicket: outcome.brokerDealTicket ?? null,
          brokerMessage: outcome.message ?? null,
          attemptCount: 1,
          executedAt: new Date(),
        });
      } else if (outcome.status === 'FAILED') {
        failedCount += 1;
        await this.actionRepo.updateItem(item.id, principal.userId, {
          status: TradeActionItemStatus.FAILED,
          brokerRetcode: outcome.brokerRetcode ?? null,
          brokerMessage: outcome.message ?? null,
          errorCode: ErrorCode.BROKER_UNAVAILABLE,
          attemptCount: 1,
          executedAt: new Date(),
        });
      } else {
        // Ambiguous outcome — mark UNKNOWN_RECONCILE (do NOT blindly retry!).
        unknownReconcileCount += 1;
        await this.actionRepo.updateItem(item.id, principal.userId, {
          status: TradeActionItemStatus.UNKNOWN_RECONCILE,
          brokerMessage: outcome.message ?? 'Ambiguous broker response — reconciliation required.',
          errorCode: ErrorCode.AMBIGUOUS_OUTCOME,
          attemptCount: 1,
          executedAt: new Date(),
        });
      }
    }

    let finalStatus: TradeActionStatus;
    if (unknownReconcileCount > 0) {
      finalStatus = TradeActionStatus.NEEDS_RECONCILIATION;
    } else if (failedCount > 0 && succeededCount > 0) {
      finalStatus = TradeActionStatus.PARTIAL_FAILURE;
    } else if (failedCount > 0 && succeededCount === 0) {
      finalStatus = TradeActionStatus.FAILED;
    } else {
      finalStatus = TradeActionStatus.COMPLETED;
    }

    const finalized = await this.actionRepo.finalizeAction({
      actionId: claimed.id,
      userId: principal.userId,
      status: finalStatus,
      completedAt: new Date(),
      summaryJson: {
        ...claimed.summary,
        skippedCount,
        succeededCount,
        failedCount,
        unknownReconcileCount,
      },
      errorCode: unknownReconcileCount > 0 ? ErrorCode.AMBIGUOUS_OUTCOME : null,
      errorMessage:
        unknownReconcileCount > 0
          ? 'One or more tickets returned an ambiguous response. Call /reconcile — do NOT blindly retry.'
          : null,
    });

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action:
        finalStatus === TradeActionStatus.NEEDS_RECONCILIATION
          ? 'TRADE_ACTION_RECONCILIATION_REQUIRED'
          : 'TRADE_ACTION_EXECUTED',
      resourceType: 'TRADE_ACTION',
      resourceId: finalized.id,
      targetUserId: principal.userId,
      outcome:
        finalStatus === TradeActionStatus.FAILED ? AuditOutcome.FAILURE : AuditOutcome.SUCCESS,
      correlationId,
      metadata: {
        accountId: acc.id,
        status: finalStatus,
        succeededCount,
        failedCount,
        unknownReconcileCount,
        isSimulated: finalized.isSimulated,
      },
    });

    // Re-sync account snapshot so REST & /account WebSocket reflect updated simulated positions.
    await this.accounts.syncAccount(principal, acc.id, correlationId);
    await this.accounts.publishEvent({
      type: 'account:trade-action',
      accountId: acc.id,
      userId: principal.userId,
      isSimulated: finalized.isSimulated,
      tradeAction: finalized,
    });

    return finalized;
  }

  public async cancelPreview(
    principal: AuthenticatedPrincipal,
    accountId: string,
    actionId: string,
    correlationId: string,
  ): Promise<TradeActionDto> {
    const acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const action = await this.actionRepo.findByIdForUser(actionId, acc.id, principal.userId);
    if (!action) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Trade action not found.', HttpStatus.NOT_FOUND);
    }
    const cancelled = await this.actionRepo.transitionStatusAtomic({
      actionId: action.id,
      userId: principal.userId,
      expectedStatus: TradeActionStatus.PREVIEWED,
      expectedVersion: action.version,
      nextStatus: TradeActionStatus.CANCELLED,
      completedAt: new Date(),
    });
    if (!cancelled) {
      throw new AppException(
        ErrorCode.PREVIEW_ALREADY_USED,
        `Trade action cannot be cancelled from status '${action.status}'.`,
        HttpStatus.CONFLICT,
      );
    }

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'TRADE_ACTION_CANCELLED',
      resourceType: 'TRADE_ACTION',
      resourceId: cancelled.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
    });

    return cancelled;
  }

  /**
   * Reconciles tickets stuck in UNKNOWN_RECONCILE by inspecting actual provider position state.
   * Never re-submits a trade command.
   */
  public async reconcileAction(
    principal: AuthenticatedPrincipal,
    accountId: string,
    actionId: string,
    correlationId: string,
  ): Promise<TradeActionDto> {
    const acc = await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const action = await this.actionRepo.findByIdForUser(actionId, acc.id, principal.userId);
    if (!action) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Trade action not found.', HttpStatus.NOT_FOUND);
    }
    if (action.status !== TradeActionStatus.NEEDS_RECONCILIATION) {
      return action;
    }

    const credRef = acc.credentialRef ?? `mock://${acc.userId}/${acc.id}`;
    const isCloseAction =
      action.actionType === TradeActionType.CLOSE_SELECTED ||
      action.actionType === TradeActionType.CLOSE_PROFIT_ONLY ||
      action.actionType === TradeActionType.CLOSE_ALL;

    let succeededCount = 0;
    let failedCount = 0;
    let skippedCount = 0;

    for (const item of action.items) {
      if (item.status === TradeActionItemStatus.SUCCEEDED) {
        succeededCount += 1;
        continue;
      }
      if (item.status === TradeActionItemStatus.FAILED) {
        failedCount += 1;
        continue;
      }
      if (item.status === TradeActionItemStatus.SKIPPED) {
        skippedCount += 1;
        continue;
      }

      const currentPos = await this.provider.reconcileTicket(credRef, item.positionTicket);
      let resolvedSucceeded = false;

      if (isCloseAction) {
        resolvedSucceeded = currentPos === null;
      } else if (currentPos !== null) {
        const slMatches =
          (item.requestedStopLoss ?? null) === (currentPos.stopLoss ?? null);
        const tpMatches =
          (item.requestedTakeProfit ?? null) === (currentPos.takeProfit ?? null);
        resolvedSucceeded = slMatches && tpMatches;
      }

      if (resolvedSucceeded) {
        succeededCount += 1;
        await this.actionRepo.updateItem(item.id, principal.userId, {
          status: TradeActionItemStatus.SUCCEEDED,
          brokerMessage: 'Reconciled against provider state: requested change WAS applied.',
          errorCode: null,
          reconciledAt: new Date(),
        });
      } else {
        failedCount += 1;
        await this.actionRepo.updateItem(item.id, principal.userId, {
          status: TradeActionItemStatus.FAILED,
          brokerMessage: 'Reconciled against provider state: requested change was NOT applied.',
          errorCode: ErrorCode.BROKER_UNAVAILABLE,
          reconciledAt: new Date(),
        });
      }
    }

    const nextStatus =
      failedCount > 0 && succeededCount > 0
        ? TradeActionStatus.PARTIAL_FAILURE
        : failedCount > 0
          ? TradeActionStatus.FAILED
          : TradeActionStatus.COMPLETED;

    const finalized = await this.actionRepo.finalizeAction({
      actionId: action.id,
      userId: principal.userId,
      status: nextStatus,
      completedAt: new Date(),
      summaryJson: {
        ...action.summary,
        skippedCount,
        succeededCount,
        failedCount,
        unknownReconcileCount: 0,
      },
      errorCode: null,
      errorMessage: null,
    });

    await this.audit.log({
      actorUserId: principal.userId,
      actorRole: principal.roles.join(','),
      action: 'TRADE_ACTION_EXECUTED',
      resourceType: 'TRADE_ACTION',
      resourceId: finalized.id,
      targetUserId: principal.userId,
      outcome: AuditOutcome.SUCCESS,
      correlationId,
      metadata: { reconciled: true, status: nextStatus, succeededCount, failedCount },
    });

    await this.accounts.syncAccount(principal, acc.id, correlationId);
    await this.accounts.publishEvent({
      type: 'account:trade-action',
      accountId: acc.id,
      userId: principal.userId,
      isSimulated: finalized.isSimulated,
      tradeAction: finalized,
    });

    this.logger.debug({ actionId: finalized.id, nextStatus }, 'Reconciled ambiguous trade action.');
    return finalized;
  }

  public async getAction(
    principal: AuthenticatedPrincipal,
    accountId: string,
    actionId: string,
  ): Promise<TradeActionDto> {
    await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const action = await this.actionRepo.findByIdForUser(actionId, accountId, principal.userId);
    if (!action) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Trade action not found.', HttpStatus.NOT_FOUND);
    }
    return action;
  }

  public async listActions(
    principal: AuthenticatedPrincipal,
    accountId: string,
    page: number,
    limit: number,
  ): Promise<{ items: TradeActionDto[]; total: number; page: number; limit: number }> {
    await this.accounts.getOwnedRecordOrThrow(accountId, principal.userId);
    const res = await this.actionRepo.listForAccount(accountId, principal.userId, page, limit);
    return { ...res, page, limit };
  }

  private filterCandidates(
    positions: PositionSnapshotRecord[],
    dto: BulkActionPreviewDto,
  ): PositionSnapshotRecord[] {
    let list = positions;
    if (dto.symbol) {
      const sym = dto.symbol.trim().toUpperCase();
      list = list.filter((p) => p.symbol.toUpperCase() === sym);
    }
    const ticketSet = new Set([
      ...(dto.positionTickets ?? []),
      ...(dto.modifications ?? []).map((m) => m.positionTicket),
    ]);

    switch (dto.actionType) {
      case TradeActionType.SET_ALL_BUY_TPSL:
        return list.filter((p) => p.side === PositionSide.BUY);
      case TradeActionType.SET_ALL_SELL_TPSL:
        return list.filter((p) => p.side === PositionSide.SELL);
      case TradeActionType.MODIFY_SELECTED:
      case TradeActionType.CLOSE_SELECTED:
        return list.filter((p) => ticketSet.has(p.positionTicket));
      case TradeActionType.CLOSE_PROFIT_ONLY:
        return list.filter((p) => new Decimal(p.profit).gt(0));
      case TradeActionType.AUTO_BREAKEVEN_TP1:
        return ticketSet.size > 0
          ? list.filter((p) => ticketSet.has(p.positionTicket))
          : list;
      case TradeActionType.CLOSE_ALL:
      default:
        return list;
    }
  }
}
