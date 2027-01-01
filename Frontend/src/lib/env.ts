/**
 * Public frontend environment accessors.
 * Only NEXT_PUBLIC_* variables are allowed in browser bundles.
 * Never place secrets, database URLs, or broker keys here.
 */

const DEFAULT_API_URL = 'http://localhost:4000/api/v1';
const DEFAULT_WS_URL = 'http://localhost:4000';

export function getApiBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim();
  const url = raw && raw.length > 0 ? raw : DEFAULT_API_URL;
  return url.replace(/\/+$/, '');
}

export function getWsBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_WS_URL?.trim();
  const url = raw && raw.length > 0 ? raw : DEFAULT_WS_URL;
  return url.replace(/\/+$/, '');
}

/**
 * Optional public Cloudflare Turnstile site key.
 * When empty, the Turnstile widget is hidden (backend remains gated by TURNSTILE_ENABLED).
 */
export function getTurnstileSiteKey(): string {
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';
}
