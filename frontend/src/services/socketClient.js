import { io } from 'socket.io-client';

export function createSocketConnection() {
  return io();
}
