import {
  BreakevenPolicyEvaluationDto,
  BreakevenPolicyItemDecisionDto,
  PositionSide,
} from '@bui-help/shared-types';
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PositionSnapshotRecord } from '../accounts/broker-account-repository.interface';
import { SymbolsService } from '../symbols/symbols.service';
import { TradeValidationService } from './trade-validation.service';

export interface BreakevenPolicyInput {
  triggerMode: 'PROFIT_POINTS' | 'TP1_PRICE';
  triggerPoints?: number;
  tp1Price?: number;
  offsetPoints: number;
  onlyImproveStopLoss: boolean;
  positionTickets?: string[];
}

/**
 * Deterministic Auto Breakeven policy evaluator (NO autonomous trade execution).
 * Evaluates open positions against explicit policy criteria and broker stopsLevel,
 * returning eligible tickets that the user must explicitly preview & confirm.
 */
@Injectable()
export class BreakevenPolicyService {
  constructor(
    private readonly symbolsService: SymbolsService,
    private readonly validator: TradeValidationService,
  ) {}

  public async evaluate(params: {
    accountId: string;
    isSimulated: boolean;
    positions: PositionSnapshotRecord[];
    bidHint: number | null;
    askHint: number | null;
    policy: BreakevenPolicyInput;
  }): Promise<BreakevenPolicyEvaluationDto> {
    const ticketFilter =
      params.policy.positionTickets && params.policy.positionTickets.length > 0
        ? new Set(params.policy.positionTickets)
        : null;

    const candidates = ticketFilter
      ? params.positions.filter((p) => ticketFilter.has(p.positionTicket))
      : params.positions;

    const items: BreakevenPolicyItemDecisionDto[] = [];
    const eligibleTickets: string[] = [];

    for (const pos of candidates) {
      const spec = await this.symbolsService.getSymbolOrThrow(pos.symbol);
      const point = new Decimal(spec.point);
      const bid = params.bidHint ?? Number(pos.currentPrice);
      const ask =
        params.askHint ??
        Number(pos.currentPrice) + Number(spec.point) * Number(spec.defaultSpreadPoints || 30);
      const refPrice = new Decimal(pos.side === PositionSide.BUY ? bid : ask);
      const open = new Decimal(pos.openPrice);
      const profitDist =
        pos.side === PositionSide.BUY ? refPrice.minus(open) : open.minus(refPrice);
      const profitPts = profitDist.div(point).toDecimalPlaces(1, Decimal.ROUND_HALF_UP);

      const proposedSlNum = this.validator.computeBreakevenStop({
        side: pos.side,
        openPrice: pos.openPrice,
        offsetPoints: params.policy.offsetPoints,
        spec,
      });
      const proposedSl = new Decimal(proposedSlNum).toFixed(spec.digits);

      if (profitDist.lte(0)) {
        items.push({
          positionTicket: pos.positionTicket,
          symbol: pos.symbol,
          side: pos.side,
          openPrice: pos.openPrice,
          currentPrice: refPrice.toFixed(spec.digits),
          currentStopLoss: pos.stopLoss,
          proposedStopLoss: proposedSl,
          profitPoints: profitPts.toString(),
          decision: 'NOT_IN_PROFIT',
          reason: 'Position is currently at breakeven or in floating loss.',
        });
        continue;
      }

      const triggered =
        params.policy.triggerMode === 'PROFIT_POINTS'
          ? profitPts.gte(params.policy.triggerPoints ?? 0)
          : params.policy.tp1Price !== undefined &&
            (pos.side === PositionSide.BUY
              ? refPrice.gte(params.policy.tp1Price)
              : refPrice.lte(params.policy.tp1Price));

      if (!triggered) {
        items.push({
          positionTicket: pos.positionTicket,
          symbol: pos.symbol,
          side: pos.side,
          openPrice: pos.openPrice,
          currentPrice: refPrice.toFixed(spec.digits),
          currentStopLoss: pos.stopLoss,
          proposedStopLoss: proposedSl,
          profitPoints: profitPts.toString(),
          decision: 'TRIGGER_NOT_REACHED',
          reason:
            params.policy.triggerMode === 'PROFIT_POINTS'
              ? `Floating profit ${profitPts.toString()} pts is below trigger ${params.policy.triggerPoints ?? 0} pts.`
              : `Current price ${refPrice.toFixed(spec.digits)} has not reached TP1 ${params.policy.tp1Price}.`,
        });
        continue;
      }

      if (params.policy.onlyImproveStopLoss && pos.stopLoss !== null) {
        const existing = new Decimal(pos.stopLoss);
        const alreadyBetterOrEqual =
          pos.side === PositionSide.BUY
            ? existing.gte(proposedSlNum)
            : existing.lte(proposedSlNum);
        if (alreadyBetterOrEqual) {
          items.push({
            positionTicket: pos.positionTicket,
            symbol: pos.symbol,
            side: pos.side,
            openPrice: pos.openPrice,
            currentPrice: refPrice.toFixed(spec.digits),
            currentStopLoss: pos.stopLoss,
            proposedStopLoss: proposedSl,
            profitPoints: profitPts.toString(),
            decision: 'ALREADY_PROTECTED',
            reason: `Existing Stop Loss ${pos.stopLoss} already meets or exceeds breakeven ${proposedSl}.`,
          });
          continue;
        }
      }

      const stopCheck = this.validator.validateStops({
        side: pos.side,
        currentBid: bid,
        currentAsk: ask,
        stopLoss: proposedSlNum,
        takeProfit: undefined,
        existingStopLoss: pos.stopLoss,
        existingTakeProfit: pos.takeProfit,
        spec,
      });

      if (!stopCheck.valid) {
        items.push({
          positionTicket: pos.positionTicket,
          symbol: pos.symbol,
          side: pos.side,
          openPrice: pos.openPrice,
          currentPrice: refPrice.toFixed(spec.digits),
          currentStopLoss: pos.stopLoss,
          proposedStopLoss: proposedSl,
          profitPoints: profitPts.toString(),
          decision: 'INSUFFICIENT_STOPS_DISTANCE',
          reason: stopCheck.errors.join(' '),
        });
        continue;
      }

      eligibleTickets.push(pos.positionTicket);
      items.push({
        positionTicket: pos.positionTicket,
        symbol: pos.symbol,
        side: pos.side,
        openPrice: pos.openPrice,
        currentPrice: refPrice.toFixed(spec.digits),
        currentStopLoss: pos.stopLoss,
        proposedStopLoss: proposedSl,
        profitPoints: profitPts.toString(),
        decision: 'MOVE_TO_BREAKEVEN',
        reason: 'Eligible for breakeven SL move via explicit preview & confirm.',
      });
    }

    return {
      accountId: params.accountId,
      isSimulated: params.isSimulated,
      autonomousExecutionEnabled: false,
      triggerMode: params.policy.triggerMode,
      triggerPoints:
        params.policy.triggerMode === 'PROFIT_POINTS' ? (params.policy.triggerPoints ?? 0) : null,
      tp1Price:
        params.policy.triggerMode === 'TP1_PRICE' && params.policy.tp1Price !== undefined
          ? String(params.policy.tp1Price)
          : null,
      offsetPoints: params.policy.offsetPoints,
      eligibleTickets,
      items,
      note: 'Policy evaluation only — NO order or SL modification was executed. Pass eligibleTickets to POST /bulk-actions/preview with AUTO_BREAKEVEN_TP1 to review and confirm.',
    };
  }
}
