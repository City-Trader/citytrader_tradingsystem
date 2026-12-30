import { getApiBaseUrl } from './env';

let accessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;
let sessionEpoch = 0;

export function getSessionEpoch(): number {
  return sessionEpoch;
}

/**
 * Clears the in-memory access token and bumps sessionEpoch so any in-flight
 * refresh or profile fetch from before logout cannot restore a stale session.
 */
export function invalidateAccessToken(): void {
  sessionEpoch += 1;
  accessToken = null;
}

export class ApiError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly requestId: string | null;
  public readonly details: unknown;
  public readonly isAborted: boolean;

  constructor(params: {
    code: string;
    message: string;
    status: number;
    requestId?: string | null;
    details?: unknown;
    isAborted?: boolean;
  }) {
    super(`${params.code}: ${params.message}`);
    this.name = 'ApiError';
    this.code = params.code;
    this.status = params.status;
    this.requestId = params.requestId ?? null;
    this.details = params.details;
    this.isAborted = params.isAborted ?? false;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof ApiError) return error.isAborted;
  return error instanceof DOMException && error.name === 'AbortError';
}

export function setAccessToken(token: string | null): void {
  if (token === null) {
    sessionEpoch += 1;
  }
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function buildQueryString(
  params: Record<string, string | number | boolean | null | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

export function createTimeoutSignal(timeoutMs: number, outerSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  }, timeoutMs);

  const forwardAbort = () => {
    controller.abort(outerSignal?.reason);
  };

  if (outerSignal) {
    if (outerSignal.aborted) {
      forwardAbort();
    } else {
      outerSignal.addEventListener('abort', forwardAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', forwardAbort);
    },
  };
}

/**
 * Single-flight refresh coordinator.
 * Atomic refresh token rotation with reuse detection requires at most one
 * in-flight POST /auth/refresh request at a time.
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    const startEpoch = sessionEpoch;
    const apiUrl = getApiBaseUrl();
    refreshPromise = fetch(`${apiUrl}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) {
          if (startEpoch === sessionEpoch) {
            accessToken = null;
          }
          return null;
        }
        const body = (await res.json()) as {
          success?: boolean;
          data?: { accessToken?: string };
        };
        const nextToken =
          body?.success && typeof body.data?.accessToken === 'string'
            ? body.data.accessToken
            : null;
        // Discard stale refresh if logout/invalidation occurred while in flight.
        if (startEpoch !== sessionEpoch) {
          return null;
        }
        accessToken = nextToken;
        return nextToken;
      })
      .catch(() => {
        if (startEpoch === sessionEpoch) {
          accessToken = null;
        }
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

export interface ApiRequestOptions extends RequestInit {
  retryOn401?: boolean;
  timeoutMs?: number;
}

function buildAuthHeaders(options: RequestInit): Headers {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  return headers;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  const headerRequestId = res.headers.get('x-request-id');
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      const json = (await res.json()) as {
        error?: { code?: string; message?: string; details?: unknown };
        requestId?: string;
      };
      return new ApiError({
        code: json?.error?.code ?? `HTTP_${res.status}`,
        message: json?.error?.message ?? (res.statusText || 'Request failed'),
        status: res.status,
        requestId: json?.requestId ?? headerRequestId,
        details: json?.error?.details,
      });
    } catch {
      // Fall through to generic HTTP error.
    }
  }
  return new ApiError({
    code: `HTTP_${res.status}`,
    message: res.statusText || 'Request failed',
    status: res.status,
    requestId: headerRequestId,
  });
}

async function executeFetch(
  path: string,
  options: ApiRequestOptions,
): Promise<Response> {
  const { retryOn401 = true, timeoutMs, signal: outerSignal, ...fetchInit } = options;
  const url = `${getApiBaseUrl()}${path}`;
  const timed = timeoutMs ? createTimeoutSignal(timeoutMs, outerSignal ?? undefined) : null;

  try {
    const res = await fetch(url, {
      ...fetchInit,
      headers: buildAuthHeaders(fetchInit),
      credentials: 'include',
      cache: 'no-store',
      signal: timed?.signal ?? outerSignal,
    });

    if (res.status === 401 && retryOn401) {
      const startEpoch = sessionEpoch;
      const newToken = await refreshAccessToken();
      if (newToken && startEpoch === sessionEpoch) {
        return executeFetch(path, { ...options, retryOn401: false });
      }
    }

    return res;
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new ApiError({
        code: err.name === 'TimeoutError' ? 'REQUEST_TIMEOUT' : 'REQUEST_ABORTED',
        message: err.name === 'TimeoutError' ? 'The request timed out.' : 'The request was cancelled.',
        status: 0,
        isAborted: err.name === 'AbortError',
      });
    }
    throw new ApiError({
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Network request failed.',
      status: 0,
    });
  } finally {
    timed?.cleanup();
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit | ApiRequestOptions = {},
  retryOn401 = true,
): Promise<T> {
  const merged: ApiRequestOptions = {
    ...options,
    retryOn401:
      'retryOn401' in options && typeof options.retryOn401 === 'boolean'
        ? options.retryOn401
        : retryOn401,
  };

  const res = await executeFetch(path, merged);
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const headerRequestId = res.headers.get('x-request-id');
  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new ApiError({
      code: 'UNEXPECTED_CONTENT_TYPE',
      message: `Expected JSON response, received ${contentType || 'unknown content type'}.`,
      status: res.status,
      requestId: headerRequestId,
    });
  }

  const json = (await res.json()) as {
    success?: boolean;
    error?: { code?: string; message?: string; details?: unknown };
    requestId?: string;
  };

  if (json?.success === false) {
    throw new ApiError({
      code: json.error?.code ?? `HTTP_${res.status}`,
      message: json.error?.message ?? 'Request failed',
      status: res.status,
      requestId: json.requestId ?? headerRequestId,
      details: json.error?.details,
    });
  }

  return json as T;
}

/**
 * Downloads non-JSON text responses (e.g. text/csv exports) without calling res.json().
 */
export async function apiDownloadText(
  path: string,
  options: ApiRequestOptions = {},
): Promise<{ text: string; contentType: string; requestId: string | null }> {
  const res = await executeFetch(path, options);
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const text = await res.text();
  return {
    text,
    contentType: res.headers.get('content-type') ?? 'text/plain; charset=utf-8',
    requestId: res.headers.get('x-request-id'),
  };
}

/**
 * Downloads binary responses safely as a Blob.
 */
export async function apiDownloadBlob(
  path: string,
  options: ApiRequestOptions = {},
): Promise<{ blob: Blob; contentType: string; requestId: string | null }> {
  const res = await executeFetch(path, options);
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const blob = await res.blob();
  return {
    blob,
    contentType: res.headers.get('content-type') ?? 'application/octet-stream',
    requestId: res.headers.get('x-request-id'),
  };
}
