import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

/** All SQL lives here. The rest of the server only calls these functions. */
export function createStore(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users (id), body TEXT NOT NULL, sent_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_room ON messages (room_id, id);
    INSERT OR IGNORE INTO rooms (name) VALUES ('General'), ('Help');
  `);

  const sql = {
    addUser: db.prepare('INSERT INTO users (name, password_hash) VALUES (?, ?)'),
    userByName: db.prepare('SELECT * FROM users WHERE name = ?'),
    addSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    session: db.prepare('SELECT u.id, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'),
    endSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    dropExpired: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    rooms: db.prepare('SELECT id, name FROM rooms ORDER BY id'),
    room: db.prepare('SELECT id, name FROM rooms WHERE id = ?'),
    addRoom: db.prepare('INSERT INTO rooms (name) VALUES (?)'),
    addMessage: db.prepare('INSERT INTO messages (room_id, user_id, body, sent_at) VALUES (?, ?, ?, ?)'),
    history: db.prepare(`SELECT m.id, m.room_id AS roomId, m.body, m.sent_at AS sentAt, u.id AS userId, u.name AS userName
      FROM messages m JOIN users u ON u.id = m.user_id WHERE m.room_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`),
  };

  return {
    addUser: (name, passwordHash) => ({ id: Number(sql.addUser.run(name, passwordHash).lastInsertRowid), name }),
    userByName: (name) => sql.userByName.get(name),
    /** Returns the token once. Only its hash is stored, so a leaked database holds no usable logins. */
    startSession(userId) {
      sql.dropExpired.run(Date.now());
      const token = randomBytes(32).toString('base64url');
      sql.addSession.run(hashToken(token), userId, Date.now() + SESSION_MS);
      return { token, maxAge: SESSION_MS };
    },
    userByToken: (token) => (token ? sql.session.get(hashToken(token), Date.now()) : undefined),
    endSession: (token) => sql.endSession.run(hashToken(token)),
    rooms: () => sql.rooms.all(),
    room: (id) => sql.room.get(id),
    addRoom: (name) => ({ id: Number(sql.addRoom.run(name).lastInsertRowid), name }),
    addMessage(roomId, user, body) {
      const sentAt = Date.now();
      const id = Number(sql.addMessage.run(roomId, user.id, body, sentAt).lastInsertRowid);
      return { id, roomId, body, sentAt, userId: user.id, userName: user.name };
    },
    /** One page of messages, oldest first. `before` is the id to page back from. */
    history: (roomId, before = Number.MAX_SAFE_INTEGER, limit = 50) => sql.history.all(roomId, before, limit).reverse(),
    close: () => db.close(),
  };
}

export const isDuplicate = (error) => /UNIQUE constraint failed/.test(error?.message ?? '');
