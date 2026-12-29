import { io, Socket } from 'socket.io-client';
import { getAccessToken, refreshAccessToken } from './api';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? 'http://localhost:4000';

export function createAppSocket(
  namespace: '/market' | '/account' | '/signals' | '/notifications',
): Socket {
  const socket = io(`${WS_URL}${namespace}`, {
    transports: ['websocket'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15000,
    auth: (cb) => {
      const token = getAccessToken();
      cb(token ? { token } : {});
    },
  });

  socket.on('connect_error', async (err) => {
    const code = (err as Error & { data?: { code?: string } }).data?.code;
    if (code === 'UNAUTHORIZED') {
      const newToken = await refreshAccessToken();
      if (newToken) {
        socket.auth = { token: newToken };
        socket.connect();
      }
    }
  });

  return socket;
}