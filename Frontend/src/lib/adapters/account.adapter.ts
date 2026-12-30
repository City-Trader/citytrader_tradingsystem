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
  if (account.provider === 'METARPC') return 'Demo · Read-only';
  return 'Read-only';
}

/**
 * Filters positions strictly to canonical XAUUSD.
 * Never exposes unrelated instruments in City Trader.
 */
export function filterGoldPositions(
  positions: readonly BrokerPositionDto[] | undefined | null,
): BrokerPositionDto[] {
  if (!positions || positions.length === 0) return [];
  return positions.filter((p) => p.symbol.trim().toUpperCase() === GOLD_SYMBOL);
}

/**
 * Filters pending orders strictly to canonical XAUUSD.
 */
export function filterGoldPendingOrders(
  orders: readonly PendingOrderDto[] | undefined | null,
): PendingOrderDto[] {
  if (!orders || orders.length === 0) return [];
  return orders.filter((o) => o.symbol.trim().toUpperCase() === GOLD_SYMBOL);
}

/**
 * Checks whether an account-positions response contains non-XAUUSD instruments
 * that were filtered out on the client.
 */
export function hasFilteredOutSymbols(
  positionsData: AccountPositionsResponseDto | null,
): boolean {
  if (!positionsData) return false;
  return (
    positionsData.positions.some((p) => p.symbol.trim().toUpperCase() !== GOLD_SYMBOL) ||
    positionsData.pendingOrders.some((o) => o.symbol.trim().toUpperCase() !== GOLD_SYMBOL)
  );
}

/**
 * Extracts strictly the XAUUSD entry from exposure.bySymbol[].
 * Never substitutes account-wide totals for XAUUSD exposure.
 */
export function extractGoldExposure(
  exposure: AccountExposureDto | null,
): AccountExposureSymbolDto | null {
  if (!exposure?.bySymbol?.length) return null;
  return (
    exposure.bySymbol.find((entry) => entry.symbol.trim().toUpperCase() === GOLD_SYMBOL) ?? null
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
