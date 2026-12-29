import {
  AccountHistoryItemDto,
  AccountType,
  MarketDataProviderType,
  PendingOrderDto,
  PositionSide,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import {
  BrokerAccountSummary,
  BrokerPosition,
  ExecutionOutcome,
  QuoteHint,
  TradingAccountProvider,
  TradingProviderHealth,
} from '../interfaces/trading-account-provider.interface';

interface SimulatedAccountState {
  accountLogin: string;
  brokerServer: string;
  accountType: AccountType;
  currency: string;
  balance: Decimal;
  leverage: number;
  positions: Map<string, BrokerPosition>;
  pendingOrders: PendingOrderDto[];
  history: AccountHistoryItemDto[];
  dealCounter: bigint;
  seenIdempotency: Map<string, ExecutionOutcome>;
}

/**
 * Simulated DEMO TradingAccountProvider for Phase 5 development and automated testing.
 *
 * Honesty & Safety Guarantees:
 *  - Always marked isSimulated=true and supportsLiveTrading=false.
 *  - NEVER connects to Lirunex or executes real broker orders.
 *  - Preserves MT5 ticket IDs as strings (BigInt-safe).
 *  - Supports deterministic ambiguous-outcome simulation for reconciliation testing.
 */
@Injectable()
export class MockTradingAccountProvider implements TradingAccountProvider {
  public readonly providerType = MarketDataProviderType.MOCK;
  public readonly isSimulated = true;
  public readonly supportsLiveTrading = false;

  private readonly accounts = new Map<string, SimulatedAccountState>();
  private readonly ambiguousHooks = new Map<string, 'APPLY_THEN_TIMEOUT' | 'DROP_AND_TIMEOUT'>();

  public getHealth(): TradingProviderHealth {
    return {
      provider: this.providerType,
      configured: true,
      isSimulated: true,
      supportsLiveTrading: false,
      message:
        'Simulated MOCK demo trading provider active. Real broker execution is strictly disabled.',
    };
  }

  /**
   * Test/dev hook to deterministically simulate an uncertain broker timeout on next operation.
   * - APPLY_THEN_TIMEOUT: broker actually applied the change, but response timed out.
   * - DROP_AND_TIMEOUT: broker dropped the change and response timed out.
   */
  public setNextAmbiguousMode(
    credentialRef: string,
    positionTicket: string,
    mode: 'APPLY_THEN_TIMEOUT' | 'DROP_AND_TIMEOUT',
  ): void {
    this.ambiguousHooks.set(`${credentialRef}:${positionTicket}`, mode);
  }

  public async getAccountSummary(
    credentialRef: string,
    options?: {
      accountLogin?: string;
      brokerServer?: string;
      accountType?: AccountType;
      currency?: string;
      quoteHint?: QuoteHint | null;
    },
  ): Promise<BrokerAccountSummary> {
    const state = this.ensureAccount(credentialRef, options);
    const positions = await this.getOpenPositions(credentialRef, options);
    const floating = positions.reduce(
      (sum, p) => sum.plus(p.profit).plus(p.swap).plus(p.commission),
      new Decimal(0),
    );
    const usedMargin = positions.reduce((sum, p) => {
      const notional = new Decimal(p.volume).times(100).times(p.openPrice);
      const isCent = state.currency === 'USC';
      const scaled = isCent ? notional.times(100) : notional;
      return sum.plus(scaled.div(state.leverage));
    }, new Decimal(0));
    const equity = state.balance.plus(floating);
    const freeMargin = equity.minus(usedMargin);

    return {
      accountLogin: state.accountLogin,
      brokerServer: state.brokerServer,
      accountType: state.accountType,
      currency: state.currency,
      balance: state.balance.toFixed(2),
      equity: equity.toFixed(2),
      margin: usedMargin.toFixed(2),
      freeMargin: freeMargin.toFixed(2),
      leverage: state.leverage,
      isSimulated: true,
      capturedAtUtc: new Date().toISOString(),
    };
  }

  public async getOpenPositions(
    credentialRef: string,
    options?: {
      accountLogin?: string;
      currency?: string;
      quoteHint?: QuoteHint | null;
    },
  ): Promise<BrokerPosition[]> {
    const state = this.ensureAccount(credentialRef, options);
    const bid = new Decimal(options?.quoteHint?.bid ?? 3635.99);
    const ask = new Decimal(options?.quoteHint?.ask ?? 3636.29);
    const isCent = state.currency === 'USC';

    return Array.from(state.positions.values()).map((pos) => {
      const current = pos.side === PositionSide.BUY ? bid : ask;
      const diff =
        pos.side === PositionSide.BUY
          ? current.minus(pos.openPrice)
          : new Decimal(pos.openPrice).minus(current);
      // Mock XAUUSD linear contract: 100 oz per lot; USC scaled x100 once.
      const usdProfit = diff.times(pos.volume).times(100);
      const profit = isCent ? usdProfit.times(100) : usdProfit;

      const updated: BrokerPosition = {
        ...pos,
        currentPrice: current.toFixed(2),
        profit: profit.toFixed(2),
        isSimulated: true,
      };
      state.positions.set(pos.positionTicket, updated);
      return { ...updated };
    });
  }

  public async getPendingOrders(credentialRef: string): Promise<PendingOrderDto[]> {
    const state = this.ensureAccount(credentialRef);
    return state.pendingOrders.map((o) => ({ ...o }));
  }

  public async getTradeHistory(credentialRef: string): Promise<AccountHistoryItemDto[]> {
    const state = this.ensureAccount(credentialRef);
    return [...state.history].sort((a, b) => b.closedAtUtc.localeCompare(a.closedAtUtc));
  }

  public async modifyPositionTpSl(
    credentialRef: string,
    positionTicket: string,
    stopLoss: string | null,
    takeProfit: string | null,
    idempotencyKey: string,
  ): Promise<ExecutionOutcome> {
    const state = this.ensureAccount(credentialRef);
    const idem = state.seenIdempotency.get(idempotencyKey);
    if (idem) return idem;

    const pos = state.positions.get(positionTicket);
    if (!pos) {
      return {
        positionTicket,
        status: 'FAILED',
        brokerRetcode: 10036,
        message: 'Simulated position ticket not found (already closed).',
      };
    }

    const hookKey = `${credentialRef}:${positionTicket}`;
    const hook = this.ambiguousHooks.get(hookKey);
    if (hook) {
      this.ambiguousHooks.delete(hookKey);
      if (hook === 'APPLY_THEN_TIMEOUT') {
        state.positions.set(positionTicket, {
          ...pos,
          stopLoss,
          takeProfit,
        });
      }
      const uncertain: ExecutionOutcome = {
        positionTicket,
        status: 'UNKNOWN_RECONCILE',
        message:
          'Simulated broker response timeout. Do NOT retry blindly — reconcile position ticket first.',
      };
      state.seenIdempotency.set(idempotencyKey, uncertain);
      return uncertain;
    }

    state.positions.set(positionTicket, {
      ...pos,
      stopLoss,
      takeProfit,
    });
    const outcome: ExecutionOutcome = {
      positionTicket,
      status: 'SUCCEEDED',
      brokerRetcode: 10009,
      brokerDealTicket: this.nextDealTicket(state),
      message: 'Simulated SL/TP modified (MOCK — no real broker call).',
    };
    state.seenIdempotency.set(idempotencyKey, outcome);
    return outcome;
  }

  public async closePosition(
    credentialRef: string,
    positionTicket: string,
    volume: string | null,
    idempotencyKey: string,
    options?: { quoteHint?: QuoteHint | null },
  ): Promise<ExecutionOutcome> {
    const state = this.ensureAccount(credentialRef);
    const idem = state.seenIdempotency.get(idempotencyKey);
    if (idem) return idem;

    const pos = state.positions.get(positionTicket);
    if (!pos) {
      return {
        positionTicket,
        status: 'FAILED',
        brokerRetcode: 10036,
        message: 'Simulated position ticket not found (already closed).',
      };
    }

    const closePrice =
      pos.side === PositionSide.BUY
        ? new Decimal(options?.quoteHint?.bid ?? pos.currentPrice)
        : new Decimal(options?.quoteHint?.ask ?? pos.currentPrice);
    const posVol = new Decimal(pos.volume);
    const requestedVol = volume ? new Decimal(volume) : posVol;
    if (requestedVol.lte(0) || requestedVol.gt(posVol)) {
      return {
        positionTicket,
        status: 'FAILED',
        brokerRetcode: 10014,
        message: `Invalid close volume ${requestedVol.toString()} for position volume ${posVol.toString()}.`,
      };
    }

    const isCent = state.currency === 'USC';
    const diff =
      pos.side === PositionSide.BUY
        ? closePrice.minus(pos.openPrice)
        : new Decimal(pos.openPrice).minus(closePrice);
    const realizedUsd = diff.times(requestedVol).times(100);
    const realized = isCent ? realizedUsd.times(100) : realizedUsd;

    const hookKey = `${credentialRef}:${positionTicket}`;
    const hook = this.ambiguousHooks.get(hookKey);
    if (hook) {
      this.ambiguousHooks.delete(hookKey);
      if (hook === 'APPLY_THEN_TIMEOUT') {
        this.applyCloseToState(state, pos, requestedVol, closePrice, realized, 'SIMULATED_CLOSE');
      }
      const uncertain: ExecutionOutcome = {
        positionTicket,
        status: 'UNKNOWN_RECONCILE',
        message:
          'Simulated broker close timeout. Do NOT retry blindly — reconcile position ticket first.',
      };
      state.seenIdempotency.set(idempotencyKey, uncertain);
      return uncertain;
    }

    this.applyCloseToState(state, pos, requestedVol, closePrice, realized, 'SIMULATED_CLOSE');

    const outcome: ExecutionOutcome = {
      positionTicket,
      status: 'SUCCEEDED',
      brokerRetcode: 10009,
      brokerDealTicket: this.nextDealTicket(state),
      message: requestedVol.lt(posVol)
        ? `Simulated partial close of ${requestedVol.toFixed(2)} lots (MOCK).`
        : 'Simulated position closed (MOCK — no real broker call).',
    };
    state.seenIdempotency.set(idempotencyKey, outcome);
    return outcome;
  }

  public async reconcileTicket(
    credentialRef: string,
    positionTicket: string,
  ): Promise<BrokerPosition | null> {
    const state = this.ensureAccount(credentialRef);
    const pos = state.positions.get(positionTicket);
    return pos ? { ...pos } : null;
  }

  private applyCloseToState(
    state: SimulatedAccountState,
    pos: BrokerPosition,
    closeVol: Decimal,
    closePrice: Decimal,
    realized: Decimal,
    exitReason: string,
  ): void {
    const remaining = new Decimal(pos.volume).minus(closeVol);
    state.balance = state.balance.plus(realized).plus(pos.swap).plus(pos.commission);
    state.history.push({
      positionTicket: pos.positionTicket,
      symbol: pos.symbol,
      side: pos.side,
      volume: closeVol.toFixed(2),
      openPrice: pos.openPrice,
      closePrice: closePrice.toFixed(2),
      stopLoss: pos.stopLoss,
      takeProfit: pos.takeProfit,
      swap: pos.swap,
      commission: pos.commission,
      profit: realized.toFixed(2),
      exitReason,
      openedAtUtc: pos.openedAtUtc,
      closedAtUtc: new Date().toISOString(),
      isSimulated: true,
    });
    if (remaining.lte(0)) {
      state.positions.delete(pos.positionTicket);
    } else {
      state.positions.set(pos.positionTicket, {
        ...pos,
        volume: remaining.toFixed(2),
      });
    }
  }

  private nextDealTicket(state: SimulatedAccountState): string {
    state.dealCounter += 1n;
    return state.dealCounter.toString();
  }

  private ensureAccount(
    credentialRef: string,
    options?: {
      accountLogin?: string;
      brokerServer?: string;
      accountType?: AccountType;
      currency?: string;
    },
  ): SimulatedAccountState {
    let existing = this.accounts.get(credentialRef);
    if (existing) return existing;

    const currency = (options?.currency ?? (options?.accountType === AccountType.CENT_DEMO ? 'USC' : 'USD')).toUpperCase();
    const isCent = currency === 'USC';
    const balance = isCent ? new Decimal('100000.00') : new Decimal('10000.00');
    const now = Date.now();
    const baseTicket = 9000010000n + BigInt(Math.abs(this.hashSeed(credentialRef)) % 100000) * 100n;

    const positions = new Map<string, BrokerPosition>();
    // Seed 3 deterministic simulated XAUUSD positions:
    // 1. Profitable BUY (eligible for CLOSE_PROFIT_ONLY, SET_ALL_BUY_TPSL, AUTO_BREAKEVEN_TP1)
    // 2. Losing BUY (tests average entry & selective filtering)
    // 3. Open SELL (tests SET_ALL_SELL_TPSL & side separation)
    const p1 = (baseTicket + 1n).toString();
    const p2 = (baseTicket + 2n).toString();
    const p3 = (baseTicket + 3n).toString();

    positions.set(p1, {
      positionTicket: p1,
      symbol: 'XAUUSD',
      side: PositionSide.BUY,
      volume: '0.10',
      openPrice: '3625.00',
      currentPrice: '3635.99',
      stopLoss: null,
      takeProfit: null,
      swap: '0.00',
      commission: isCent ? '-70.00' : '-0.70',
      profit: isCent ? '10990.00' : '109.90',
      magicNumber: '202605',
      comment: 'MOCK_BUY_PROFIT',
      openedAtUtc: new Date(now - 3600_000 * 3).toISOString(),
      isSimulated: true,
    });
    positions.set(p2, {
      positionTicket: p2,
      symbol: 'XAUUSD',
      side: PositionSide.BUY,
      volume: '0.20',
      openPrice: '3640.00',
      currentPrice: '3635.99',
      stopLoss: null,
      takeProfit: null,
      swap: '0.00',
      commission: isCent ? '-140.00' : '-1.40',
      profit: isCent ? '-8020.00' : '-80.20',
      magicNumber: '202605',
      comment: 'MOCK_BUY_DRAWDOWN',
      openedAtUtc: new Date(now - 3600_000 * 2).toISOString(),
      isSimulated: true,
    });
    positions.set(p3, {
      positionTicket: p3,
      symbol: 'XAUUSD',
      side: PositionSide.SELL,
      volume: '0.10',
      openPrice: '3642.00',
      currentPrice: '3636.29',
      stopLoss: null,
      takeProfit: null,
      swap: '0.00',
      commission: isCent ? '-70.00' : '-0.70',
      profit: isCent ? '5710.00' : '57.10',
      magicNumber: '202605',
      comment: 'MOCK_SELL_PROFIT',
      openedAtUtc: new Date(now - 3600_000).toISOString(),
      isSimulated: true,
    });

    existing = {
      accountLogin: options?.accountLogin ?? 'MOCK-500001',
      brokerServer: options?.brokerServer ?? 'MOCK-DEMO-01',
      accountType: options?.accountType ?? (isCent ? AccountType.CENT_DEMO : AccountType.DEMO),
      currency,
      balance,
      leverage: 500,
      positions,
      pendingOrders: [
        {
          orderTicket: (baseTicket + 51n).toString(),
          symbol: 'XAUUSD',
          orderType: 'BUY_LIMIT',
          volume: '0.10',
          price: '3615.00',
          stopLoss: '3605.00',
          takeProfit: '3640.00',
          comment: 'MOCK_PENDING_LIMIT',
          placedAtUtc: new Date(now - 1800_000).toISOString(),
          expiresAtUtc: null,
          isSimulated: true,
        },
      ],
      history: [
        {
          positionTicket: (baseTicket + 90n).toString(),
          symbol: 'XAUUSD',
          side: PositionSide.BUY,
          volume: '0.10',
          openPrice: '3618.00',
          closePrice: '3626.50',
          stopLoss: '3612.00',
          takeProfit: '3626.50',
          swap: '0.00',
          commission: isCent ? '-70.00' : '-0.70',
          profit: isCent ? '8500.00' : '85.00',
          exitReason: 'TP_HIT_SIMULATED',
          openedAtUtc: new Date(now - 86400_000).toISOString(),
          closedAtUtc: new Date(now - 80000_000).toISOString(),
          isSimulated: true,
        },
      ],
      dealCounter: baseTicket + 500n,
      seenIdempotency: new Map(),
    };
    this.accounts.set(credentialRef, existing);
    return existing;
  }

  private hashSeed(input: string): number {
    let hash = 0;
    for (let i = 0; i < input.length; i++) {
      hash = (hash * 31 + input.charCodeAt(i)) | 0;
    }
    return hash;
  }
}
