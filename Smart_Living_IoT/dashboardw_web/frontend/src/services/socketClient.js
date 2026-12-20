import { io } from 'socket.io-client';

// ======================================================
// REALTIME SOCKET.IO CONNECTION
// ======================================================

export function createSocketConnection(token) {
  return io({
    path: '/socket.io',

    auth: {
      token,
    },

    autoConnect: false,

    reconnection: true,
    reconnectionAttempts: Infinity,

    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,

    timeout: 10000,

    transports: [
      'websocket',
      'polling',
    ],
  });
}
