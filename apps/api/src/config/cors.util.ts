export interface CorsPolicyConfig {
  allowedOrigins: string[];
  previewOriginRegex?: string;
  isProduction: boolean;
}

export interface CorsMatcher {
  isAllowed(origin: string | undefined): boolean;
  expressOrigin: (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void,
  ) => void;
}

/**
 * Compiles a strict CORS matcher supporting:
 * - Non-browser server-to-server requests (missing Origin header)
 * - Exact allowlist entries (development, staging, production frontend URLs)
 * - Optional strictly-anchored regex for Vercel preview URLs of THIS project only
 *
 * Wildcard '*' is forbidden in production by env validation and refused here as defense-in-depth.
 */
export function createCorsMatcher(policy: CorsPolicyConfig): CorsMatcher {
  const exactOrigins = new Set(
    policy.allowedOrigins.map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean),
  );

  let previewRegex: RegExp | null = null;
  if (policy.previewOriginRegex && policy.previewOriginRegex.trim() !== '') {
    const raw = policy.previewOriginRegex.trim();
    if (!raw.startsWith('^') || !raw.endsWith('$')) {
      throw new Error(
        'CORS_PREVIEW_ORIGIN_REGEX must be strictly anchored with ^ and $ to prevent origin spoofing.',
      );
    }
    previewRegex = new RegExp(raw);
  }

  const isAllowed = (origin: string | undefined): boolean => {
    if (!origin) {
      return true;
    }
    const normalized = origin.trim().replace(/\/+$/, '');
    if (!policy.isProduction && exactOrigins.has('*')) {
      return true;
    }
    if (exactOrigins.has(normalized)) {
      return true;
    }
    if (previewRegex && previewRegex.test(normalized)) {
      return true;
    }
    return false;
  };

  return {
    isAllowed,
    expressOrigin: (origin, callback) => {
      if (isAllowed(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin '${origin ?? ''}' is not permitted by CORS policy.`), false);
    },
  };
}
