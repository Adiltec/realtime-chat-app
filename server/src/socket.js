import { WebSocketServer } from 'ws';
import { readToken } from './http.js';

const MAX_BODY = 2000;
const BURST = 10; // messages allowed at once
const REFILL_MS = 1000; // one more is allowed after each second

/**
 * Client to server: { type: 'join', roomId } | { type: 'message', roomId, body, ref } | { type: 'typing', roomId }
 * Server to client: joined, message, typing, online, room, error
 */
export function attachSocket(server, { store, allowedOrigins, heartbeatMs = 30_000 }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  // The login is checked before the connection is upgraded, so strangers never get a socket.
  server.on('upgrade', (req, socket, head) => {
    const refuse = (line) => socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`);
    if (new URL(req.url, 'http://localhost').pathname !== '/ws') return refuse('404 Not Found');
    // Browsers do not apply CORS to WebSockets, so the origin is checked here.
    if (req.headers.origin && !allowedOrigins.includes(req.headers.origin)) return refuse('403 Forbidden');
    const token = readToken(req.headers.cookie);
    const user = store.userByToken(token);
    if (!user) return refuse('401 Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => {
      Object.assign(ws, { user, token, roomId: null, alive: true, tokens: BURST, refilled: Date.now() });
      wss.emit('connection', ws);
    });
  });

  const send = (ws, data) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(data));
  const broadcast = (data, filter = () => true) => wss.clients.forEach((ws) => filter(ws) && send(ws, data));

  // One person with two tabs open is listed once.
  const sendOnline = () => {
    const users = new Map([...wss.clients].filter((ws) => ws.readyState === ws.OPEN).map((ws) => [ws.user.id, ws.user]));
    broadcast({ type: 'online', users: [...users.values()].sort((a, b) => a.name.localeCompare(b.name)) });
  };

  function takeToken(ws) {
    const now = Date.now();
    ws.tokens = Math.min(BURST, ws.tokens + (now - ws.refilled) / REFILL_MS);
    ws.refilled = now;
    if (ws.tokens < 1) return false;
    ws.tokens -= 1;
    return true;
  }

  const handlers = {
    join(ws, { roomId }) {
      const room = store.room(roomId);
      if (!room) return send(ws, { type: 'error', message: 'Room not found.' });
      ws.roomId = room.id;
      send(ws, { type: 'joined', roomId: room.id, messages: store.history(room.id) });
    },
    message(ws, { body, ref }) {
      const text = typeof body === 'string' ? body.trim() : '';
      const fail = (message) => send(ws, { type: 'error', message, ref });
      if (!ws.roomId) return fail('Join a room first.');
      if (!text || text.length > MAX_BODY) return fail(`Messages need 1 to ${MAX_BODY} characters.`);
      if (!takeToken(ws)) return fail('You are sending messages too quickly.');
      const message = store.addMessage(ws.roomId, ws.user, text);
      // ref lets the sender match this to the copy it already shows.
      broadcast({ type: 'message', message, ref }, (other) => other.roomId === ws.roomId);
    },
    typing(ws) {
      if (ws.roomId) broadcast({ type: 'typing', roomId: ws.roomId, user: ws.user }, (o) => o !== ws && o.roomId === ws.roomId);
    },
  };

  wss.on('connection', (ws) => {
    sendOnline();
    ws.on('pong', () => (ws.alive = true));
    ws.on('close', sendOnline);
    ws.on('error', () => ws.terminate());
    ws.on('message', (raw) => {
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        return send(ws, { type: 'error', message: 'Messages must be JSON.' });
      }
      if (!Object.hasOwn(handlers, data?.type)) return send(ws, { type: 'error', message: 'Unknown message type.' });
      handlers[data.type](ws, data);
    });
  });

  // A lost network connection sends no close event. A client that misses a ping is dropped.
  const heartbeat = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (!ws.alive) return ws.terminate();
      ws.alive = false;
      ws.ping();
    });
  }, heartbeatMs);

  return {
    roomAdded: (room) => broadcast({ type: 'room', room }),
    logout: (token) => wss.clients.forEach((ws) => ws.token === token && ws.close(4001, 'Logged out')),
    close() {
      clearInterval(heartbeat);
      wss.clients.forEach((ws) => ws.terminate());
      wss.close();
    },
  };
}
