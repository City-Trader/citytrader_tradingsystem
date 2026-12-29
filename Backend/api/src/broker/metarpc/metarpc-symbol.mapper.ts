import {
  EntitlementTier,
  MarketDataProviderType,
  PriceBasis,
  SymbolCategory,
  SymbolSpecDto,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import { MetaRpcQuote, MetaRpcSymbolParams } from './metarpc-client.interface';
import { normalizeMetaRpcTickTimeMs } from './metarpc-time.util';

export interface BrokerConfirmedQuoteSession {
  from: string;
  to: string;
  utcServerShiftMinutes?: number;
}

function extractHourMinute(iso: string): string | null {
  const m = iso.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : null;
}

/**
 * Builds truthful session metadata for non-simulated MetaRPC broker symbols.
 * Never emits "Default mock ..." descriptions on real broker responses.
 */
export function buildMetaRpcTradingSession(
  brokerServer: string,
  confirmedQuoteSession?: BrokerConfirmedQuoteSession | null,
): TradingSessionConfig {
  const shiftMinutes = confirmedQuoteSession?.utcServerShiftMinutes ?? 120;
  const shiftHours = Math.round(shiftMinutes / 60);
  const timezone = shiftHours === 0 ? 'UTC' : `Etc/GMT${shiftHours > 0 ? '-' : '+'}${Math.abs(shiftHours)}`;

  const fromHm = confirmedQuoteSession ? extractHourMinute(confirmedQuoteSession.from) : null;
  const toHm = confirmedQuoteSession ? extractHourMinute(confirmedQuoteSession.to) : null;

  if (fromHm && toHm && fromHm !== toHm) {
    const toHourBroker = Number(toHm.slice(0, 2));
    const fromHourBroker = Number(fromHm.slice(0, 2));
    const toHourUtc = (toHourBroker - shiftHours + 24) % 24;
    const fromHourUtc = (fromHourBroker - shiftHours + 24) % 24;
    return {
      timezone,
      dailyRolloverHour: 0,
      weeklyCloseDayUtc: 5,
      weeklyCloseHourUtc: toHourUtc,
      weeklyOpenDayUtc: 0,
      weeklyOpenHourUtc: fromHourUtc,
      ...(toHourUtc !== fromHourUtc
        ? { dailyBreakStartHourUtc: toHourUtc, dailyBreakEndHourUtc: fromHourUtc }
        : {}),
      description: `Broker-reported MT5 quote session on ${brokerServer}: Mon-Fri ${fromHm}-${toHm} server time (${timezone}, offset ${shiftHours >= 0 ? '+' : ''}${shiftHours}h UTC).`,
    };
  }

  return {
    timezone,
    dailyRolloverHour: 0,
    weeklyCloseDayUtc: 5,
    weeklyCloseHourUtc: 22,
    weeklyOpenDayUtc: 0,
    weeklyOpenHourUtc: 22,
    dailyBreakStartHourUtc: 22,
    dailyBreakEndHourUtc: 23,
    description: `Broker quote session schedule not confirmed via API for ${brokerServer}; using baseline ${timezone} daily rollover (00:00 server time).`,
  };
}

export function resolveBrokerSymbol(
  canonicalSymbol: string,
  symbolMap: Record<string, string>,
): string {
  const key = canonicalSymbol.trim().toUpperCase();
  return symbolMap[key] ?? key;
}

export function resolveCanonicalSymbol(
  brokerSymbol: string,
  symbolMap: Record<string, string>,
): string {
  const normalized = brokerSymbol.trim();
  for (const [canonical, mappedBroker] of Object.entries(symbolMap)) {
    if (mappedBroker.toLowerCase() === normalized.toLowerCase()) {
      return canonical.toUpperCase();
    }
  }
  return normalized.toUpperCase();
}

export function inferSymbolCategory(canonicalSymbol: string): SymbolCategory {
  const s = canonicalSymbol.toUpperCase();
  if (s.includes('XAU') || s.includes('XAG')) return SymbolCategory.METALS;
  if (s.includes('BTC') || s.includes('ETH')) return SymbolCategory.CRYPTO;
  if (s.includes('US30') || s.includes('NAS') || s.includes('SPX')) return SymbolCategory.INDICES;
  return SymbolCategory.FOREX;
}

export function mapMetaRpcSymbolSpec(
  params: MetaRpcSymbolParams,
  canonicalSymbol: string,
  brokerServer: string,
  confirmedQuoteSession?: BrokerConfirmedQuoteSession | null,
): SymbolSpecDto {
  const digits = Number.isFinite(params.digits) && params.digits >= 0 ? Math.trunc(params.digits) : 2;
  const point = params.point > 0 ? params.point : Math.pow(10, -digits);
  return {
    canonicalSymbol: canonicalSymbol.toUpperCase(),
    brokerSymbol: params.name,
    brokerServer,
    provider: MarketDataProviderType.METARPC,
    description: params.description || `${canonicalSymbol.toUpperCase()} (${params.name})`,
    category: inferSymbolCategory(canonicalSymbol),
    baseCurrency: params.currencyBase || canonicalSymbol.slice(0, 3).toUpperCase(),
    quoteCurrency: params.currencyProfit || canonicalSymbol.slice(3, 6).toUpperCase() || 'USD',
    digits,
    point: point.toFixed(Math.max(digits, 5)),
    tickSize: (params.tickSize > 0 ? params.tickSize : point).toFixed(Math.max(digits, 5)),
    tickValue: (params.tickValue >= 0 ? params.tickValue : 0).toFixed(5),
    contractSize: (params.contractSize > 0 ? params.contractSize : 1).toFixed(4),
    minLot: (params.volumeMin > 0 ? params.volumeMin : 0.01).toFixed(4),
    maxLot: (params.volumeMax > 0 ? params.volumeMax : 100).toFixed(4),
    lotStep: (params.volumeStep > 0 ? params.volumeStep : 0.01).toFixed(4),
    stopsLevelPoints: Math.max(0, Math.trunc(params.stopsLevel ?? 0)),
    freezeLevelPoints: Math.max(0, Math.trunc(params.freezeLevel ?? 0)),
    defaultSpreadPoints: String(Math.max(0, Math.trunc(params.spread ?? 0))),
    commissionPerLot: '0.00',
    priceBasis: PriceBasis.BID,
    isMockSpec: false,
    isEnabled: params.exists !== false,
    minEntitlementTier: EntitlementTier.AUTHENTICATED,
    tradingSessions: buildMetaRpcTradingSession(brokerServer, confirmedQuoteSession),
  };
}

export type QuoteValidationResult =
  | {
      ok: true;
      bid: number;
      ask: number;
      spread: number;
      timeMsc: number;
      ageMs: number;
      freshness: 'FRESH' | 'DELAYED' | 'STALE';
    }
  | {
      ok: false;
      reason:
        | 'SYMBOL_MISMATCH'
        | 'NON_POSITIVE_PRICE'
        | 'CROSSED_QUOTE'
        | 'INVALID_TIMESTAMP';
      detail: string;
    };

export function validateMetaRpcQuote(input: {
  quote: MetaRpcQuote;
  expectedBrokerSymbol: string;
  digits: number;
  nowMs?: number;
  delayedMs?: number;
  staleMs?: number;
  maxFutureSkewMs?: number;
}): QuoteValidationResult {
  const { quote, expectedBrokerSymbol, digits } = input;
  const nowMs = input.nowMs ?? Date.now();
  const delayedMs = input.delayedMs ?? 5_000;
  const staleMs = input.staleMs ?? 15_000;
  const maxFutureSkewMs = input.maxFutureSkewMs ?? 5_000;

  if (quote.symbol.trim().toLowerCase() !== expectedBrokerSymbol.trim().toLowerCase()) {
    return {
      ok: false,
      reason: 'SYMBOL_MISMATCH',
      detail: `Expected '${expectedBrokerSymbol}' but received '${quote.symbol}'.`,
    };
  }

  if (
    !Number.isFinite(quote.bid) ||
    !Number.isFinite(quote.ask) ||
    quote.bid <= 0 ||
    quote.ask <= 0
  ) {
    return {
      ok: false,
      reason: 'NON_POSITIVE_PRICE',
      detail: 'Bid and Ask prices must both be finite and strictly positive.',
    };
  }

  if (quote.ask < quote.bid) {
    return {
      ok: false,
      reason: 'CROSSED_QUOTE',
      detail: `Crossed quote rejected: bid=${quote.bid}, ask=${quote.ask}.`,
    };
  }

  const ts = normalizeMetaRpcTickTimeMs(quote.time, nowMs, maxFutureSkewMs);
  if (!ts.ok || ts.utcMs === undefined) {
    return {
      ok: false,
      reason: 'INVALID_TIMESTAMP',
      detail: ts.reason ?? 'Invalid tick timestamp.',
    };
  }

  const ageMs = Math.max(0, nowMs - ts.utcMs);
  const freshness: 'FRESH' | 'DELAYED' | 'STALE' =
    ageMs > staleMs ? 'STALE' : ageMs > delayedMs ? 'DELAYED' : 'FRESH';

  return {
    ok: true,
    bid: quote.bid,
    ask: quote.ask,
    spread: Number((quote.ask - quote.bid).toFixed(Math.max(0, digits))),
    timeMsc: ts.utcMs,
    ageMs,
    freshness,
  };
}
