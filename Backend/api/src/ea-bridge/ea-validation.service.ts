import {
  AccountType,
  EaPendingOrderType,
  EaSymbolSpecDto,
  ErrorCode,
  Mt5AccountMode,
  PositionSide,
  TradingRiskLimitDto,
} from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { AppException } from '../common/exceptions/app.exception';

export interface ValidatedOrderResult {
  volume: string;
  requestedPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
}

const ALLOWED_BROKER_SYMBOL_PATTERN = /^[A-Za-z0-9._-]{3,32}$/;

/**
 * Pure, fail-closed validation service for XAUUSD DEMO-only MT5 EA Bridge.
 * - Rejects REAL, CONTEST, and UNKNOWN MT5 account modes unconditionally.
 * - Restricts canonical instrument strictly to XAUUSD.
 * - Performs all numeric/lot/stop-distance arithmetic using Decimal.js.
 */
@Injectable()
export class EaValidationService {
  public assertCanonicalXauusd(symbol?: string | null): 'XAUUSD' {
    const clean = (symbol ?? 'XAUUSD').trim().toUpperCase();
    if (clean !== 'XAUUSD') {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Only XAUUSD is permitted in Phase 1 EA trading. Rejected symbol '${clean}'.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return 'XAUUSD';
  }

  public normalizeBrokerSymbol(brokerSymbol: string): string {
    const clean = brokerSymbol.trim();
    if (!ALLOWED_BROKER_SYMBOL_PATTERN.test(clean)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Broker symbol contains invalid characters or length.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return clean;
  }

  /**
   * Independent server-side MT5 account trade mode verification.
   * Only explicit DEMO is allowed; REAL, CONTEST, and UNKNOWN are ALWAYS rejected.
   */
  public assertVerifiedDemoMode(
    rawMode: unknown,
    accountType?: AccountType,
  ): Mt5AccountMode.DEMO {
    const normalized = String(rawMode ?? '')
      .trim()
      .toUpperCase();

    if (accountType === AccountType.LIVE || accountType === AccountType.CENT_LIVE) {
      throw new AppException(
        ErrorCode.LIVE_TRADING_BLOCKED,
        'Real/LIVE trading accounts are strictly prohibited on the Phase 1 EA Demo Bridge.',
        HttpStatus.FORBIDDEN,
        { reportedMode: normalized || 'UNKNOWN', accountType },
      );
    }

    if (normalized === 'REAL' || normalized === '2' || normalized === 'ACCOUNT_TRADE_MODE_REAL') {
      throw new AppException(
        ErrorCode.LIVE_TRADING_BLOCKED,
        'MT5 account reported REAL trading mode. Only verified DEMO accounts are allowed.',
        HttpStatus.FORBIDDEN,
        { reportedMode: 'REAL' },
      );
    }

    if (
      normalized === 'CONTEST' ||
      normalized === '1' ||
      normalized === 'ACCOUNT_TRADE_MODE_CONTEST'
    ) {
      throw new AppException(
        ErrorCode.LIVE_TRADING_BLOCKED,
        'MT5 account reported CONTEST trading mode. Only verified DEMO accounts are allowed.',
        HttpStatus.FORBIDDEN,
        { reportedMode: 'CONTEST' },
      );
    }

    if (normalized !== 'DEMO' && normalized !== '0' && normalized !== 'ACCOUNT_TRADE_MODE_DEMO') {
      throw new AppException(
        ErrorCode.LIVE_TRADING_BLOCKED,
        'MT5 account trading mode could not be verified as DEMO (failing closed).',
        HttpStatus.FORBIDDEN,
        { reportedMode: normalized || 'UNKNOWN' },
      );
    }

    return Mt5AccountMode.DEMO;
  }

  public normalizePrice(raw: string | number, spec: EaSymbolSpecDto, label: string): Decimal {
    let d: Decimal;
    try {
      d = new Decimal(raw);
    } catch {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Invalid ${label} price.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!d.isFinite() || d.lte(0)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `${label} price must be a positive finite number.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const tick = new Decimal(spec.tickSize || spec.point || '0.01');
    if (tick.gt(0)) {
      const steps = d.div(tick).round();
      return new Decimal(steps.times(tick).toFixed(spec.digits));
    }
    return new Decimal(d.toFixed(spec.digits));
  }

  public validateVolume(
    rawVolume: string | number,
    spec: EaSymbolSpecDto,
    riskLimit: TradingRiskLimitDto,
    options?: { maxPositionVolume?: string },
  ): string {
    let vol: Decimal;
    try {
      vol = new Decimal(rawVolume);
    } catch {
      throw new AppException(
        ErrorCode.INVALID_VOLUME,
        'Volume must be a valid decimal string.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!vol.isFinite() || vol.lte(0)) {
      throw new AppException(
        ErrorCode.INVALID_VOLUME,
        'Volume must be greater than zero.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const minVol = new Decimal(spec.minVolume);
    const maxBrokerVol = new Decimal(spec.maxVolume);
    const maxRiskVol = new Decimal(riskLimit.maxVolume);
    const effectiveMax = options?.maxPositionVolume
      ? Decimal.min(maxBrokerVol, maxRiskVol, new Decimal(options.maxPositionVolume))
      : Decimal.min(maxBrokerVol, maxRiskVol);
    const step = new Decimal(spec.volumeStep);

    if (vol.lt(minVol)) {
      throw new AppException(
        ErrorCode.INVALID_VOLUME,
        `Volume ${vol.toString()} is below broker minimum ${minVol.toString()} lot.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (vol.gt(effectiveMax)) {
      throw new AppException(
        ErrorCode.INVALID_VOLUME,
        `Volume ${vol.toString()} exceeds maximum allowed volume ${effectiveMax.toString()} lot.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (step.gt(0)) {
      const remainder = vol.minus(minVol).mod(step);
      if (!remainder.isZero()) {
        throw new AppException(
          ErrorCode.INVALID_VOLUME,
          `Volume ${vol.toString()} must align with step ${step.toString()}.`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }
    const decimals = Math.max(0, step.decimalPlaces());
    return vol.toFixed(decimals);
  }

  public validateMarketOrder(params: {
    side: PositionSide;
    volume: string;
    stopLoss?: string | null;
    takeProfit?: string | null;
    spec: EaSymbolSpecDto;
    riskLimit: TradingRiskLimitDto;
    openPositionCount: number;
    freeMargin: string | null;
  }): ValidatedOrderResult {
    const { spec, riskLimit } = params;
    this.assertTradableSpec(spec);

    if (params.openPositionCount >= riskLimit.maxOpenPositions) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Maximum open positions (${riskLimit.maxOpenPositions}) reached for this Demo account.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const volume = this.validateVolume(params.volume, spec, riskLimit);
    const bid = new Decimal(spec.bid);
    const ask = new Decimal(spec.ask);
    if (bid.lte(0) || ask.lte(0) || ask.lt(bid)) {
      throw new AppException(
        ErrorCode.STALE_ACCOUNT_DATA,
        'Current XAUUSD bid/ask quote from EA is invalid.',
        HttpStatus.CONFLICT,
      );
    }

    const entryRef = params.side === PositionSide.BUY ? ask : bid;
    const { stopLoss, takeProfit } = this.validateSlTp({
      side: params.side,
      entryRef,
      stopLossRaw: params.stopLoss,
      takeProfitRaw: params.takeProfit,
      spec,
      requireSl: riskLimit.requireStopLoss,
      requireTp: riskLimit.requireTakeProfit,
    });

    this.assertRoughMarginCheck(volume, entryRef, spec, params.freeMargin);

    return {
      volume,
      requestedPrice: null,
      stopLoss,
      takeProfit,
    };
  }

  public validatePendingOrder(params: {
    orderType: EaPendingOrderType;
    volume: string;
    price: string;
    stopLoss?: string | null;
    takeProfit?: string | null;
    spec: EaSymbolSpecDto;
    riskLimit: TradingRiskLimitDto;
    pendingOrderCount: number;
  }): ValidatedOrderResult {
    const { spec, riskLimit, orderType } = params;
    this.assertTradableSpec(spec);

    if (
      (orderType === 'BUY_STOP_LIMIT' || orderType === 'SELL_STOP_LIMIT') &&
      spec.supportedOrderModes &&
      !spec.supportedOrderModes.includes(orderType)
    ) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Broker symbol '${spec.brokerSymbol}' does not advertise support for ${orderType}.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (params.pendingOrderCount >= riskLimit.maxPendingOrders) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Maximum pending orders (${riskLimit.maxPendingOrders}) reached for this Demo account.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const volume = this.validateVolume(params.volume, spec, riskLimit);
    const reqPrice = this.normalizePrice(params.price, spec, 'entry');
    const bid = new Decimal(spec.bid);
    const ask = new Decimal(spec.ask);
    const minDist = new Decimal(spec.stopsLevel).times(spec.point);

    if (orderType === 'BUY_LIMIT' && reqPrice.gt(ask.minus(minDist))) {
      throw new AppException(
        ErrorCode.INVALID_STOPS_LEVEL,
        `BUY_LIMIT price must be at least ${minDist.toFixed(spec.digits)} below current Ask (${ask.toFixed(spec.digits)}).`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (orderType === 'SELL_LIMIT' && reqPrice.lt(bid.plus(minDist))) {
      throw new AppException(
        ErrorCode.INVALID_STOPS_LEVEL,
        `SELL_LIMIT price must be at least ${minDist.toFixed(spec.digits)} above current Bid (${bid.toFixed(spec.digits)}).`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (orderType === 'BUY_STOP' && reqPrice.lt(ask.plus(minDist))) {
      throw new AppException(
        ErrorCode.INVALID_STOPS_LEVEL,
        `BUY_STOP price must be at least ${minDist.toFixed(spec.digits)} above current Ask (${ask.toFixed(spec.digits)}).`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (orderType === 'SELL_STOP' && reqPrice.gt(bid.minus(minDist))) {
      throw new AppException(
        ErrorCode.INVALID_STOPS_LEVEL,
        `SELL_STOP price must be at least ${minDist.toFixed(spec.digits)} below current Bid (${bid.toFixed(spec.digits)}).`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const side = orderType.startsWith('BUY') ? PositionSide.BUY : PositionSide.SELL;
    const { stopLoss, takeProfit } = this.validateSlTp({
      side,
      entryRef: reqPrice,
      stopLossRaw: params.stopLoss,
      takeProfitRaw: params.takeProfit,
      spec,
      requireSl: riskLimit.requireStopLoss,
      requireTp: riskLimit.requireTakeProfit,
    });

    return {
      volume,
      requestedPrice: reqPrice.toFixed(spec.digits),
      stopLoss,
      takeProfit,
    };
  }

  public validateSlTp(params: {
    side: PositionSide;
    entryRef: Decimal;
    stopLossRaw?: string | null;
    takeProfitRaw?: string | null;
    spec: EaSymbolSpecDto;
    requireSl: boolean;
    requireTp: boolean;
  }): { stopLoss: string | null; takeProfit: string | null } {
    const { spec, side, entryRef } = params;
    const minDist = new Decimal(spec.stopsLevel).times(spec.point);

    const hasSl = params.stopLossRaw !== undefined && params.stopLossRaw !== null && String(params.stopLossRaw).trim() !== '';
    const hasTp = params.takeProfitRaw !== undefined && params.takeProfitRaw !== null && String(params.takeProfitRaw).trim() !== '';

    if (params.requireSl && !hasSl) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Stop Loss is required by Demo risk policy.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (params.requireTp && !hasTp) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Take Profit is required by Demo risk policy.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    let stopLoss: string | null = null;
    if (hasSl) {
      const sl = this.normalizePrice(params.stopLossRaw!, spec, 'stopLoss');
      if (side === PositionSide.BUY && sl.gt(entryRef.minus(minDist))) {
        throw new AppException(
          ErrorCode.INVALID_STOPS_LEVEL,
          `BUY Stop Loss must be below ${entryRef.minus(minDist).toFixed(spec.digits)}.`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      if (side === PositionSide.SELL && sl.lt(entryRef.plus(minDist))) {
        throw new AppException(
          ErrorCode.INVALID_STOPS_LEVEL,
          `SELL Stop Loss must be above ${entryRef.plus(minDist).toFixed(spec.digits)}.`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      stopLoss = sl.toFixed(spec.digits);
    }

    let takeProfit: string | null = null;
    if (hasTp) {
      const tp = this.normalizePrice(params.takeProfitRaw!, spec, 'takeProfit');
      if (side === PositionSide.BUY && tp.lt(entryRef.plus(minDist))) {
        throw new AppException(
          ErrorCode.INVALID_STOPS_LEVEL,
          `BUY Take Profit must be above ${entryRef.plus(minDist).toFixed(spec.digits)}.`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      if (side === PositionSide.SELL && tp.gt(entryRef.minus(minDist))) {
        throw new AppException(
          ErrorCode.INVALID_STOPS_LEVEL,
          `SELL Take Profit must be below ${entryRef.minus(minDist).toFixed(spec.digits)}.`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      takeProfit = tp.toFixed(spec.digits);
    }

    return { stopLoss, takeProfit };
  }

  private assertTradableSpec(spec: EaSymbolSpecDto): void {
    if (spec.canonicalSymbol !== 'XAUUSD') {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Only XAUUSD symbol specifications are permitted.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!spec.marketOpen) {
      throw new AppException(
        ErrorCode.STALE_ACCOUNT_DATA,
        'XAUUSD market session is currently closed on the connected MT5 terminal.',
        HttpStatus.CONFLICT,
      );
    }
    const mode = spec.tradeMode.toUpperCase();
    if (mode.includes('DISABLED') || mode.includes('CLOSEONLY')) {
      throw new AppException(
        ErrorCode.TRADING_DISABLED,
        `Broker symbol '${spec.brokerSymbol}' trade mode is '${spec.tradeMode}'.`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  private assertRoughMarginCheck(
    volume: string,
    entryRef: Decimal,
    spec: EaSymbolSpecDto,
    freeMargin: string | null,
  ): void {
    if (freeMargin === null) return;
    let free: Decimal;
    try {
      free = new Decimal(freeMargin);
    } catch {
      return;
    }
    if (!free.isFinite() || free.lte(0)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Insufficient free margin reported on the connected Demo account.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    // Sanity check using conservative 1:100 leverage upper estimate so obvious over-allocation fails early.
    const estNotional = new Decimal(volume).times(spec.contractSize || '100').times(entryRef);
    const minConservativeMargin = estNotional.div(500);
    if (free.lt(minConservativeMargin)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Insufficient free margin for requested XAUUSD Demo volume.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }
}
