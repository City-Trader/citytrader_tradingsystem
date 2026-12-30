import { isApiError } from '@/lib/api';
import { GOLD_SYMBOL } from '@/lib/constants';
import { subtractDecimalStrings } from '@/lib/format';
import type {
  AccountExposureDto,
  AccountExposureSymbolDto,
  AccountPositionsResponseDto,
  BrokerAccountDto,
  BrokerPositionDto,
  PendingOrderDto,
} from '@/types/domain';

export function isLiveAccountType(accountType: string | undefined | null): boolean {
  return accountType === 'LIVE' || accountType === 'CENT_LIVE';
}

export function isAccountReadOnlyLabel(account: BrokerAccountDto): string {
  if (account.isSimulated) return 'Simulated · Read-only';
  if (account.provider === 'EA_BRIDGE') return 'Demo · EA Bridge';
  if (account.provider === 'METARPC') return 'Demo · Read-only';
  return 'Read-only';
}

/**
 * Strict exact-match XAUUSD symbol compatibility helper.
 * Accepts canonical XAUUSD, or an exact match to the account's explicitly
 * configured and verified broker symbol mapping (e.g. XAUUSDm, or GOLD ONLY
 * when explicitly configured on that account). Never uses substring matching.
 */
export function isAuthorizedGoldSymbol(
  rawSymbol: string | null | undefined,
  authorizedBrokerSymbol?: string | null,
): boolean {
  if (typeof rawSymbol !== 'string') return false;
  const candidate = rawSymbol.trim().toUpperCase();
  if (!candidate) return false;
  if (candidate === GOLD_SYMBOL) return true;
  if (typeof authorizedBrokerSymbol === 'string') {
    const mapped = authorizedBrokerSymbol.trim().toUpperCase();
    if (mapped && /^[A-Z0-9._-]{3,32}$/.test(mapped) && candidate === mapped) {
      return true;
    }
  }
  return false;
}

/**
 * Filters positions strictly to canonical XAUUSD (or the account's verified
 * broker symbol mapping). Preserves original broker symbol on each item.
 */
export function filterGoldPositions(
  positions: readonly BrokerPositionDto[] | undefined | null,
  authorizedBrokerSymbol?: string | null,
): BrokerPositionDto[] {
  if (!positions || positions.length === 0) return [];
  return positions.filter((p) => isAuthorizedGoldSymbol(p.symbol, authorizedBrokerSymbol));
}

/**
 * Filters pending orders strictly to canonical XAUUSD (or the account's verified
 * broker symbol mapping). Preserves original broker symbol on each item.
 */
export function filterGoldPendingOrders(
  orders: readonly PendingOrderDto[] | undefined | null,
  authorizedBrokerSymbol?: string | null,
): PendingOrderDto[] {
  if (!orders || orders.length === 0) return [];
  return orders.filter((o) => isAuthorizedGoldSymbol(o.symbol, authorizedBrokerSymbol));
}

/**
 * Checks whether an account-positions response contains non-XAUUSD instruments
 * that were filtered out on the client.
 */
export function hasFilteredOutSymbols(
  positionsData: AccountPositionsResponseDto | null,
  authorizedBrokerSymbol?: string | null,
): boolean {
  if (!positionsData) return false;
  return (
    positionsData.positions.some(
      (p) => !isAuthorizedGoldSymbol(p.symbol, authorizedBrokerSymbol),
    ) ||
    positionsData.pendingOrders.some(
      (o) => !isAuthorizedGoldSymbol(o.symbol, authorizedBrokerSymbol),
    )
  );
}

/**
 * Extracts strictly the canonical XAUUSD (or verified mapped broker symbol)
 * entry from exposure.bySymbol[]. Never substitutes account-wide totals.
 */
export function extractGoldExposure(
  exposure: AccountExposureDto | null,
  authorizedBrokerSymbol?: string | null,
): AccountExposureSymbolDto | null {
  if (!exposure?.bySymbol?.length) return null;
  return (
    exposure.bySymbol.find((entry) => entry.symbol.trim().toUpperCase() === GOLD_SYMBOL) ??
    exposure.bySymbol.find((entry) =>
      isAuthorizedGoldSymbol(entry.symbol, authorizedBrokerSymbol),
    ) ??
    null
  );
}

/**
 * Computes account-wide floating P&L precisely from Decimal strings (equity - balance).
 * Falls back to null when either value is absent.
 */
export function computeAccountFloatingPnl(
  account: BrokerAccountDto | null,
  exposure?: AccountExposureDto | null,
): string | null {
  const equity = account?.lastEquity ?? exposure?.equity ?? null;
  const balance = account?.lastBalance ?? exposure?.balance ?? null;
  const diff = subtractDecimalStrings(equity, balance);
  if (diff !== null) return diff;
  return null;
}

/**
 * Returns authoritative margin level % string from account or exposure response,
 * or null when unavailable (never fabricates 0%).
 */
export function resolveAccountMarginLevel(
  account: BrokerAccountDto | null,
  exposure?: AccountExposureDto | null,
): string | null {
  return account?.lastMarginLevel ?? exposure?.marginLevelPercent ?? null;
}

/**
 * Distinguishes app-level read-only policy from upstream broker terminal protection.
 */
export function resolveUpstreamWarning(account: BrokerAccountDto | null): string | null {
  if (!account) return null;
  if (account.isSimulated) {
    return 'Simulated MOCK demo account — values are synthetic development data, not live broker funds.';
  }
  if (account.provider === 'EA_BRIDGE') {
    return 'User-owned MT5 DEMO account connected via CityTraderConnector EA Bridge. Live real-money trading remains strictly disabled.';
  }
  if (account.provider === 'METARPC') {
    return 'Read-only DEMO data from MetaRPC. Trading is disabled in City Trader; upstream terminal-level read-only protection remains NOT_VERIFIED.';
  }
  return 'Real broker connectivity is not yet configured. Trading remains disabled.';
}

export function formatAccountErrorMessage(err: unknown, fallback: string): string {
  if (!isApiError(err)) {
    return err instanceof Error ? err.message : fallback;
  }
  switch (err.code) {
    case 'EMAIL_VERIFICATION_REQUIRED':
      return 'Verify your email address before connecting a broker account.';
    case 'ACCOUNT_ALREADY_LINKED':
      return 'This MT5 account login is already linked to your profile on that server.';
    case 'LIVE_TRADING_BLOCKED':
      return 'LIVE account connections and live execution are strictly blocked.';
    case 'PROVIDER_NOT_CONFIGURED':
      return err.message.replace(/^[A-Z0-9_]+:\s*/, '') || 'Selected provider is not configured on the backend.';
    case 'ACCOUNT_NOT_FOUND':
      return 'This broker account was not found or is no longer authorized.';
    case 'FORBIDDEN':
      return err.message.replace(/^[A-Z0-9_]+:\s*/, '') || 'You are not authorized for this broker account.';
    default:
      return err.message.replace(/^[A-Z0-9_]+:\s*/, '') || fallback;
  }
}

export function formatAccountLoginValidationError(raw: string): string | null {
  const value = raw.trim();
  if (!value) return 'MT5 account login is required.';
  if (value.length < 3) return 'Account login must be at least 3 characters.';
  if (value.length > 64) return 'Account login must be at most 64 characters.';
  if (!/^[A-Za-z0-9._-]+$/.test(value)) {
    return 'Use only letters, numbers, dots, underscores, or hyphens.';
  }
  return null;
}

export function formatServerCodeValidationError(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.length > 64) return 'Server code must be at most 64 characters.';
  return null;
}
