import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { createChatServer } from '../src/server.js';

const ORIGIN = 'http://localhost:5173';
let chat;
let port;

before(async () => {
  chat = createChatServer({ allowedOrigins: [ORIGIN], loginLimit: 1000 });
  await new Promise((resolve) => chat.server.listen(0, resolve));
  port = chat.server.address().port;
});
after(() => chat.close());

async function api(method, path, { cookie, body } = {}) {
  const res = await fetch(`http://localhost:${port}/api${path}`, {
    method, headers: { 'content-type': 'application/json', ...(cookie && { cookie }) }, body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, setCookie: res.headers.get('set-cookie') };
}

async function register(name) {
  const res = await api('POST', '/register', { body: { name, password: 'test-only-pass' } });
  assert.equal(res.status, 201);
  return res.setCookie.split(';')[0];
}

/** Opens a socket and keeps everything it receives, so a test can wait for one kind of message. */
async function connect(cookie, origin = ORIGIN) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`, { headers: { cookie: cookie ?? '' }, origin });
  const received = [];
  const waiting = [];
  ws.on('message', (raw) => {
    received.push(JSON.parse(raw));
    waiting.splice(0).forEach((check) => check());
  });
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
  return {
    ws,
    send: (data) => ws.send(typeof data === 'string' ? data : JSON.stringify(data)),
    async next(match) {
      for (;;) {
        const index = received.findIndex(match);
        if (index >= 0) return received.splice(index, 1)[0];
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('No matching message arrived')), 3000);
          waiting.push(() => { clearTimeout(timer); resolve(); });
        });
      }
    },
  };
}
const type = (name) => (m) => m.type === name;

test('accounts: register, log in, log out', async () => {
  const cookie = await register('Account One');
  assert.equal((await api('GET', '/me', { cookie })).body.user.name, 'Account One');
  assert.equal((await api('POST', '/register', { body: { name: 'account one', password: 'test-only-pass' } })).status, 409);
  assert.equal((await api('POST', '/login', { body: { name: 'Account One', password: 'wrong' } })).status, 401);
  const login = await api('POST', '/login', { body: { name: 'Account One', password: 'test-only-pass' } });
  assert.match(login.setCookie, /HttpOnly/);
  assert.equal((await api('POST', '/logout', { cookie })).status, 204);
  assert.equal((await api('GET', '/me', { cookie })).status, 401);
});

test('a socket needs a login and a known origin', async () => {
  await assert.rejects(connect(null), /401/);
  await assert.rejects(connect(await register('Origin Test'), 'https://evil.example'), /403/);
});

test('messages reach the room, are saved, and stay out of other rooms', async () => {
  const [a, b, c] = await Promise.all(['Ann', 'Ben', 'Cara'].map(async (name) => connect(await register(name))));
  a.send({ type: 'join', roomId: 1 });
  b.send({ type: 'join', roomId: 1 });
  c.send({ type: 'join', roomId: 2 });
  await Promise.all([a, b, c].map((p) => p.next(type('joined'))));

  a.send({ type: 'typing' });
  assert.equal((await b.next(type('typing'))).user.name, 'Ann');
  a.send({ type: 'message', body: '  Hello <b>  ', ref: 'r1' });
  assert.equal((await a.next(type('message'))).ref, 'r1');
  const { message } = await b.next(type('message'));
  assert.deepEqual([message.body, message.userName], ['Hello <b>', 'Ann']);

  // Cara's own message arrives first, which shows that Ann's was never sent to her.
  c.send({ type: 'message', body: 'Other room' });
  assert.equal((await c.next(type('message'))).message.body, 'Other room');

  const late = await connect(await register('Late'));
  late.send({ type: 'join', roomId: 1 });
  assert.equal((await late.next(type('joined'))).messages.at(-1).body, 'Hello <b>');
  [a, b, c, late].forEach((p) => p.ws.close());
});

test('bad input gets an error and the connection stays open', async () => {
  const person = await connect(await register('Bad Input'));
  person.send('{broken');
  assert.match((await person.next(type('error'))).message, /JSON/);
  person.send({ type: 'constructor' });
  assert.match((await person.next(type('error'))).message, /Unknown/);
  person.send({ type: 'message', body: 'Hi' });
  assert.match((await person.next(type('error'))).message, /Join/);
  person.send({ type: 'join', roomId: 1 });
  await person.next(type('joined'));
  person.send({ type: 'message', body: 'x'.repeat(2001) });
  assert.match((await person.next(type('error'))).message, /2000/);
  person.ws.close();
});

test('sending too quickly is limited', async () => {
  const person = await connect(await register('Fast'));
  person.send({ type: 'join', roomId: 2 });
  for (let i = 0; i < 12; i++) person.send({ type: 'message', body: `m${i}` });
  assert.match((await person.next(type('error'))).message, /too quickly/);
  person.ws.close();
});

test('new rooms and logouts are pushed to open sockets', async () => {
  const cookie = await register('Room Maker');
  const person = await connect(cookie);
  assert.equal((await api('POST', '/rooms', { cookie, body: { name: 'Projects' } })).status, 201);
  assert.equal((await person.next(type('room'))).room.name, 'Projects');
  assert.equal((await api('POST', '/rooms', { cookie, body: { name: 'projects' } })).status, 409);
  const closed = new Promise((resolve) => person.ws.once('close', resolve));
  await api('POST', '/logout', { cookie });
  assert.equal(await closed, 4001);
});

test('older messages are read in pages', async () => {
  const cookie = await register('Reader');
  const { messages } = (await api('GET', '/rooms/2/messages', { cookie })).body;
  const older = (await api('GET', `/rooms/2/messages?before=${messages[1].id}`, { cookie })).body.messages;
  assert.deepEqual(older.map((m) => m.id), [messages[0].id]);
  assert.equal((await api('GET', '/rooms/999/messages', { cookie })).status, 404);
  assert.equal((await api('GET', '/rooms/1/messages')).status, 401);
});
