import bcrypt from 'bcryptjs';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDuplicate } from './store.js';

const COOKIE = 'chat_session';

export function readToken(cookieHeader = '') {
  const pair = cookieHeader.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

/** Login, rooms and message history. Live messages use the WebSocket in socket.js. */
export function createHttpApp({ store, onRoomAdded, onLogout, secureCookies = false, loginLimit = 20 }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));

  // httpOnly keeps the token away from page scripts. sameSite stops other sites from using it.
  const cookie = { httpOnly: true, sameSite: 'strict', secure: secureCookies, path: '/' };
  const start = (res, user) => {
    const { token, maxAge } = store.startSession(user.id);
    res.cookie(COOKIE, token, { ...cookie, maxAge }).json({ user: { id: user.id, name: user.name } });
  };
  const requireUser = (req, res, next) => {
    req.token = readToken(req.headers.cookie);
    req.user = store.userByToken(req.token);
    if (!req.user) return res.status(401).json({ error: 'Log in first.' });
    next();
  };

  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: loginLimit, legacyHeaders: false, message: { error: 'Too many attempts. Try again later.' } });

  app.post('/api/register', limiter, async (req, res) => {
    const name = String(req.body?.name ?? '').trim();
    const password = String(req.body?.password ?? '');
    if (!/^[\p{L}\p{N}_ .-]{2,30}$/u.test(name)) return res.status(422).json({ error: 'Use 2 to 30 letters or numbers for the name.' });
    if (password.length < 8 || Buffer.byteLength(password) > 72) return res.status(422).json({ error: 'Use 8 to 72 characters for the password.' });
    try {
      start(res.status(201), store.addUser(name, await bcrypt.hash(password, 12)));
    } catch (error) {
      if (isDuplicate(error)) return res.status(409).json({ error: 'That name is taken.' });
      throw error;
    }
  });

  app.post('/api/login', limiter, async (req, res) => {
    const user = store.userByName(String(req.body?.name ?? '').trim());
    if (!user || !(await bcrypt.compare(String(req.body?.password ?? ''), user.password_hash))) {
      return res.status(401).json({ error: 'Name or password is incorrect.' });
    }
    start(res, user);
  });

  app.post('/api/logout', requireUser, (req, res) => {
    store.endSession(req.token);
    onLogout(req.token);
    res.clearCookie(COOKIE, cookie).status(204).end();
  });

  app.get('/api/me', requireUser, (req, res) => res.json({ user: req.user }));
  app.get('/api/rooms', requireUser, (_req, res) => res.json({ rooms: store.rooms() }));

  app.post('/api/rooms', requireUser, (req, res) => {
    const name = String(req.body?.name ?? '').trim();
    if (name.length < 2 || name.length > 40) return res.status(422).json({ error: 'Use 2 to 40 characters for the room name.' });
    try {
      const room = store.addRoom(name);
      onRoomAdded(room);
      res.status(201).json({ room });
    } catch (error) {
      if (isDuplicate(error)) return res.status(409).json({ error: 'That room already exists.' });
      throw error;
    }
  });

  app.get('/api/rooms/:id/messages', requireUser, (req, res) => {
    const room = store.room(Number(req.params.id) || 0);
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    res.json({ messages: store.history(room.id, Number(req.query.before) || undefined) });
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  // After `npm run build` the server also delivers the client.
  const dist = fileURLToPath(new URL('../../client/dist', import.meta.url));
  if (existsSync(dist)) app.use(express.static(dist));

  app.use((error, _req, res, _next) => {
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) console.error(error);
    res.status(status).json({ error: status === 500 ? 'Something went wrong.' : 'The request could not be read.' });
  });
  return app;
}
