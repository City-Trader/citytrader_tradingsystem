export interface DevSeedValidationResult {
  enabled: boolean;
  password?: string;
}

const WEAK_SEED_PASSWORDS = new Set([
  'password',
  'password1234',
  '123456789012',
  'changeme1234',
  'citytrader123',
]);

/**
 * Validates opt-in synthetic development seed configuration.
 * - Disabled by default (SEED_DEV_ACCOUNTS !== 'true').
 * - Hard-refuses staging and production environments.
 * - Requires DEV_SEED_PASSWORD (>= 12 chars); never falls back to a default password.
 * - Never includes password values in thrown error messages.
 */
export function validateDevSeedConfig(env: NodeJS.ProcessEnv): DevSeedValidationResult {
  if (env.SEED_DEV_ACCOUNTS !== 'true') {
    return { enabled: false };
  }

  const nodeEnv = (env.NODE_ENV ?? 'development').trim().toLowerCase();
  if (nodeEnv === 'staging' || nodeEnv === 'production') {
    throw new Error(
      `[seed] Refusing to seed development accounts in NODE_ENV=${nodeEnv}. Set SEED_DEV_ACCOUNTS=false.`,
    );
  }

  const password = (env.DEV_SEED_PASSWORD ?? '').trim();
  if (password.length < 12) {
    throw new Error(
      '[seed] DEV_SEED_PASSWORD must be provided with at least 12 characters when SEED_DEV_ACCOUNTS=true (no default password exists).',
    );
  }
  const lower = password.toLowerCase();
  if (
    WEAK_SEED_PASSWORDS.has(lower) ||
    lower.includes('replace-with') ||
    lower.includes('changeme')
  ) {
    throw new Error(
      '[seed] DEV_SEED_PASSWORD appears to be a weak or placeholder value. Supply a stronger local dev password.',
    );
  }

  return { enabled: true, password };
}

export const DEV_SEED_ACCOUNT_EMAILS = [
  'dev.user@citytrader.local',
  'dev.unverified@citytrader.local',
  'dev.vip@citytrader.local',
  'dev.vip-expired@citytrader.local',
  'dev.admin@citytrader.local',
  'dev.superadmin@citytrader.local',
  'dev.legacy-ib@citytrader.local',
] as const;
