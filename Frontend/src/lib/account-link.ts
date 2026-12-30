import type { TradingSafetyStatusDto, UserProfile } from '@/types/domain';

export type LinkDecision =
  | { provider: 'METARPC' | 'MOCK'; reason: null }
  | { provider: null; reason: string };

export type ExecutionPolicyLabel =
  | 'Trading disabled · Read-only'
  | 'Policy unknown · Read-only'
  | 'Check trading settings · Read-only'
  | 'Emergency stop · Read-only'
  | 'Checking policy · Read-only';

const VALID_API_ENVIRONMENTS = new Set(['production', 'staging', 'development', 'test']);

function blocked(reason: string): LinkDecision {
  return { provider: null, reason };
}

function hasValidProviderShape(status: TradingSafetyStatusDto): boolean {
  if (!Array.isArray(status.providers) || typeof status.activeTradingAccountProvider !== 'string') {
    return false;
  }
  const seen = new Set<string>();
  for (const item of status.providers) {
    if (
      !item ||
      typeof item.provider !== 'string' ||
      !item.provider.trim() ||
      seen.has(item.provider) ||
      typeof item.configured !== 'boolean' ||
      typeof item.isSimulated !== 'boolean' ||
      typeof item.supportsLiveTrading !== 'boolean' ||
      typeof item.message !== 'string'
    ) {
      return false;
    }
    seen.add(item.provider);
  }
  return true;
}

/**
 * Fail-closed client mirror of server-side demo linking restrictions.
 * Missing, undefined, null, malformed, or contradictory values always block linking.
 * The backend remains strictly authoritative for every request.
 */
export function demoLinkDecision(
  status: TradingSafetyStatusDto | null,
  environment: string | null,
  user: UserProfile | null,
): LinkDecision {
  if (!user || typeof user !== 'object' || typeof user.id !== 'string' || !user.id.trim()) {
    return blocked('Sign in to verify account linking eligibility.');
  }
  if (!status || typeof status !== 'object' || !environment || !VALID_API_ENVIRONMENTS.has(environment)) {
    return blocked('Account status unavailable. Refresh to try again.');
  }
  if (!hasValidProviderShape(status)) {
    return blocked('Provider status response is invalid. Account linking is paused.');
  }
  if (status.emergencyStopActive === true) {
    const reason =
      typeof status.emergencyStopReason === 'string' && status.emergencyStopReason.trim()
        ? ` Reason: ${status.emergencyStopReason.trim()}`
        : '';
    return blocked(`Emergency stop is active. Account linking is paused.${reason}`);
  }
  if (
    status.emergencyStopActive !== false ||
    status.globalTradingEnabled !== false ||
    status.liveTradingEnabled !== false ||
    !user.entitlements ||
    typeof user.entitlements !== 'object' ||
    user.entitlements.tradeExecution !== false
  ) {
    return blocked('Read-only operation cannot be confirmed. Account linking is paused.');
  }

  const provider = status.activeTradingAccountProvider;
  const active = status.providers.find((item) => item.provider === provider);
  if (provider === 'MOCK' && environment !== 'development' && environment !== 'test') {
    return blocked('Simulated accounts are unavailable here. Linking requires a read-only MetaRPC demo provider.');
  }
  if (
    !active ||
    active.configured !== true ||
    active.supportsLiveTrading !== false ||
    (provider !== 'METARPC' && provider !== 'MOCK') ||
    active.isSimulated !== (provider === 'MOCK') ||
    status.isSimulatedProvider !== active.isSimulated
  ) {
    return blocked('No compatible read-only demo provider is available.');
  }
  if (user.emailVerified !== true) {
    return blocked('Verify your email before linking a demo account.');
  }
  if (!Array.isArray(user.permissions) || !user.permissions.includes('accounts:manage:own')) {
    return blocked('This profile does not have permission to link demo accounts.');
  }
  return { provider: provider === 'MOCK' ? 'MOCK' : 'METARPC', reason: null };
}

export function flagLabel(value: unknown): string {
  return typeof value === 'boolean' ? String(value) : 'Unknown';
}

export function executionPolicyLabel(params: {
  loading: boolean;
  status: TradingSafetyStatusDto | null;
  user: UserProfile | null;
}): ExecutionPolicyLabel {
  const { loading, status, user } = params;
  if (status?.emergencyStopActive === true) {
    return 'Emergency stop · Read-only';
  }
  if (loading) {
    return 'Checking policy · Read-only';
  }
  const globalFlag = status?.globalTradingEnabled;
  const liveFlag = status?.liveTradingEnabled;
  const stopFlag = status?.emergencyStopActive;
  const tradeFlag = user?.entitlements?.tradeExecution;

  if (
    typeof globalFlag !== 'boolean' ||
    typeof liveFlag !== 'boolean' ||
    typeof stopFlag !== 'boolean' ||
    typeof tradeFlag !== 'boolean'
  ) {
    return 'Policy unknown · Read-only';
  }
  if (globalFlag === false && liveFlag === false && stopFlag === false && tradeFlag === false) {
    return 'Trading disabled · Read-only';
  }
  return 'Check trading settings · Read-only';
}
