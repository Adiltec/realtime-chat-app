import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { useChat } from './useChat.js';

const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });

export default function Chat({ user, onLoggedOut }) {
  const [rooms, setRooms] = useState([]);
  const [roomId, setRoomId] = useState(null);
  const [draft, setDraft] = useState('');
  const [noOlder, setNoOlder] = useState(false);
  const list = useRef(null);
  const lastTyping = useRef(0);

  const addRoom = useCallback((room) => setRooms((all) => (all.some((r) => r.id === room.id) ? all : [...all, room])), []);
  const chat = useChat(roomId, { onRoom: addRoom, onLoggedOut });

  useEffect(() => {
    api('GET', '/rooms').then((data) => {
      setRooms(data.rooms);
      setRoomId(data.rooms[0]?.id ?? null);
    }, onLoggedOut);
  }, []);

  const newest = chat.messages.at(-1)?.id;
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [newest, roomId]);

  function send(event) {
    event.preventDefault();
    if (draft.trim() && chat.send({ type: 'message', body: draft })) {
      setDraft('');
      chat.clearError();
    }
  }

  function type(event) {
    setDraft(event.target.value);
    // At most one typing notice every two seconds.
    if (Date.now() - lastTyping.current > 2000) {
      lastTyping.current = Date.now();
      chat.send({ type: 'typing' });
    }
  }

  async function loadOlder() {
    const { messages } = await api('GET', `/rooms/${roomId}/messages?before=${chat.messages[0].id}`);
    if (messages.length) chat.prepend(messages);
    else setNoOlder(true);
  }

  async function createRoom(event) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      const { room } = await api('POST', '/rooms', { name: form.name.value });
      addRoom(room);
      openRoom(room.id);
      form.reset();
    } catch (e) {
      alert(e.message);
    }
  }

  function openRoom(id) {
    setNoOlder(false);
    setRoomId(id);
  }

  return (
    <div className="app">
      <aside>
        <h2>Rooms</h2>
        <nav>{rooms.map((r) => <button key={r.id} className={r.id === roomId ? 'room active' : 'room'} aria-current={r.id === roomId} onClick={() => openRoom(r.id)}>{r.name}</button>)}</nav>
        <form onSubmit={createRoom} className="new-room"><input name="name" placeholder="New room" aria-label="New room name" minLength={2} maxLength={40} required /><button>Add</button></form>
        <h2>Online ({chat.online.length})</h2>
        <ul className="online">{chat.online.map((u) => <li key={u.id}>{u.name}{u.id === user.id && ' (you)'}</li>)}</ul>
        <button className="link logout" onClick={() => api('POST', '/logout').finally(onLoggedOut)}>Log out</button>
      </aside>
      <main>
        <header><h1>{rooms.find((r) => r.id === roomId)?.name}</h1><span className={`status ${chat.status}`}>{chat.status}</span></header>
        <div className="messages" ref={list} role="log" aria-live="polite">
          {chat.messages.length >= 50 && !noOlder && <button className="link" onClick={loadOlder}>Load older messages</button>}
          {chat.messages.length === 0 && <p className="center">No messages yet. Say hello.</p>}
          {chat.messages.map((m) => (
            <article key={m.id} className={m.userId === user.id ? 'message mine' : 'message'}>
              <div className="meta"><b>{m.userName}</b> <time>{time.format(m.sentAt)}</time></div>
              <p>{m.body}</p>
            </article>
          ))}
        </div>
        <p className="notice">{chat.error ? <span role="alert" className="error">{chat.error}</span> : chat.typing && `${chat.typing} is typing...`}</p>
        <form className="composer" onSubmit={send}>
          <input value={draft} onChange={type} maxLength={2000} placeholder="Write a message" aria-label="Message" />
          <button disabled={chat.status !== 'connected' || !draft.trim()}>Send</button>
        </form>
      </main>
    </div>
  );
}
