import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshAccessToken } from './api';
import { getWsBaseUrl } from './env';

export type AppSocketNamespace = '/market' | '/account' | '/signals' | '/notifications';

export const MAX_WS_UNAUTHORIZED_RETRIES = 2;

export const NON_RETRYABLE_WS_ERROR_CODES = new Set<string>([
  'VIP_MEMBERSHIP_REQUIRED',
  'EMAIL_VERIFICATION_REQUIRED',
  'ACCOUNT_DISABLED',
  'SESSION_REVOKED',
  'ACCOUNT_SUSPENDED',
  'ADMIN_ROLE_CHANGED',
  'FORBIDDEN',
]);

export interface AppSocketError {
  code: string;
  message: string;
}

export interface CreateAppSocketOptions {
  onErrorCode?: (error: AppSocketError) => void;
  onUnauthorizedExhausted?: () => void;
  onReconnect?: () => void;
  onDisconnectState?: (reason: string) => void;
}

const activeSockets = new Map<Socket, AppSocketNamespace>();

/**
 * Disconnects sockets for a single namespace (e.g. /signals on VIP revocation)
 * without terminating the user's entire session.
 */
export function disconnectSocketByNamespace(namespace: AppSocketNamespace): void {
  for (const [socket, ns] of activeSockets.entries()) {
    if (ns !== namespace) continue;
    socket.io.opts.reconnection = false;
    socket.removeAllListeners();
    socket.disconnect();
    activeSockets.delete(socket);
  }
}

/**
 * Immediately closes and removes all tracked sockets (used on logout,
 * session revocation, or account suspension).
 */
export function disconnectAllSockets(): void {
  for (const socket of activeSockets.keys()) {
    socket.io.opts.reconnection = false;
    socket.removeAllListeners();
    socket.disconnect();
  }
  activeSockets.clear();
}

export function getActiveSocketCount(): number {
  return activeSockets.size;
}

function extractSocketError(err: Error): AppSocketError {
  const data = (err as Error & { data?: { code?: unknown; message?: unknown } }).data;
  const code = typeof data?.code === 'string' ? data.code : 'CONNECTION_ERROR';
  const message =
    typeof data?.message === 'string' ? data.message : err.message || 'WebSocket connection failed.';
  return { code, message };
}

export function createAppSocket(
  namespace: AppSocketNamespace,
  options: CreateAppSocketOptions = {},
): Socket {
  let unauthorizedAttempts = 0;
  let hasConnectedOnce = false;
  let permanentlyStopped = false;

  const socket = io(`${getWsBaseUrl()}${namespace}`, {
    transports: ['websocket'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15000,
    auth: (cb) => {
      const token = getAccessToken();
      cb(token ? { token } : {});
    },
  });

  activeSockets.set(socket, namespace);

  socket.on('connect', () => {
    unauthorizedAttempts = 0;
    if (hasConnectedOnce) {
      options.onReconnect?.();
    } else {
      hasConnectedOnce = true;
    }
  });

  socket.on('disconnect', (reason) => {
    options.onDisconnectState?.(reason);
    if (permanentlyStopped) {
      activeSockets.delete(socket);
    }
  });

  socket.on('connect_error', async (err) => {
    if (permanentlyStopped) return;
    const parsed = extractSocketError(err);

    if (NON_RETRYABLE_WS_ERROR_CODES.has(parsed.code)) {
      permanentlyStopped = true;
      socket.io.opts.reconnection = false;
      socket.disconnect();
      activeSockets.delete(socket);
      options.onErrorCode?.(parsed);
      return;
    }

    if (parsed.code === 'UNAUTHORIZED') {
      if (unauthorizedAttempts >= MAX_WS_UNAUTHORIZED_RETRIES) {
        permanentlyStopped = true;
        socket.io.opts.reconnection = false;
        socket.disconnect();
        activeSockets.delete(socket);
        options.onErrorCode?.(parsed);
        options.onUnauthorizedExhausted?.();
        return;
      }

      unauthorizedAttempts += 1;
      const newToken = await refreshAccessToken();
      if (permanentlyStopped) return;

      if (!newToken) {
        permanentlyStopped = true;
        socket.io.opts.reconnection = false;
        socket.disconnect();
        activeSockets.delete(socket);
        options.onErrorCode?.(parsed);
        options.onUnauthorizedExhausted?.();
        return;
      }

      socket.connect();
      return;
    }

    options.onErrorCode?.(parsed);
  });

  const originalDisconnect = socket.disconnect.bind(socket);
  socket.disconnect = (() => {
    permanentlyStopped = true;
    activeSockets.delete(socket);
    return originalDisconnect();
  }) as Socket['disconnect'];

  return socket;
}
