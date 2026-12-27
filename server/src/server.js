import { createServer } from 'node:http';
import { createHttpApp } from './http.js';
import { attachSocket } from './socket.js';
import { createStore } from './store.js';

/** Joins the store, HTTP app and WebSocket. The tests use it with a database in memory. */
export function createChatServer({ dbFile, allowedOrigins, secureCookies, loginLimit, heartbeatMs } = {}) {
  const store = createStore(dbFile);
  let socket;
  const app = createHttpApp({
    store, secureCookies, loginLimit,
    onRoomAdded: (room) => socket.roomAdded(room),
    onLogout: (token) => socket.logout(token),
  });
  const server = createServer(app);
  socket = attachSocket(server, { store, allowedOrigins: allowedOrigins ?? [], heartbeatMs });
  return {
    server,
    async close() {
      socket.close();
      await new Promise((resolve) => server.close(resolve));
      store.close();
    },
  };
}
