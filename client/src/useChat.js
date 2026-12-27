import { useCallback, useEffect, useRef, useState } from 'react';

/** Owns the WebSocket: connects, joins the current room again after a drop, and keeps live state. */
export function useChat(roomId, { onRoom, onLoggedOut }) {
  const [status, setStatus] = useState('connecting');
  const [messages, setMessages] = useState([]);
  const [online, setOnline] = useState([]);
  const [typing, setTyping] = useState(null);
  const [error, setError] = useState('');
  const socket = useRef(null);
  const room = useRef(roomId);
  const callbacks = useRef({ onRoom, onLoggedOut });
  callbacks.current = { onRoom, onLoggedOut };

  const send = useCallback((data) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    socket.current.send(JSON.stringify(data));
    return true;
  }, []);

  useEffect(() => {
    let stopped = false;
    let retry = 0;
    let retryTimer;
    let typingTimer;

    const handlers = {
      joined: (data) => data.roomId === room.current && setMessages(data.messages),
      message(data) {
        if (data.message.roomId !== room.current) return;
        setTyping(null);
        setMessages((list) => [...list, data.message]);
      },
      typing(data) {
        if (data.roomId !== room.current) return;
        setTyping(data.user.name);
        clearTimeout(typingTimer);
        typingTimer = setTimeout(() => setTyping(null), 3000);
      },
      online: (data) => setOnline(data.users),
      room: (data) => callbacks.current.onRoom(data.room),
      error: (data) => setError(data.message),
    };

    function connect() {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      socket.current = ws;
      ws.onopen = () => {
        retry = 0;
        setStatus('connected');
        if (room.current) ws.send(JSON.stringify({ type: 'join', roomId: room.current }));
      };
      ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        handlers[data.type]?.(data);
      };
      ws.onclose = (event) => {
        if (stopped) return;
        if (event.code === 4001) return callbacks.current.onLoggedOut();
        setStatus('reconnecting');
        // Wait 1, 2, 4 ... up to 15 seconds, so a restarting server is not flooded.
        retryTimer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 15000));
      };
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(typingTimer);
      socket.current?.close();
    };
  }, []);

  useEffect(() => {
    room.current = roomId;
    setMessages([]);
    setTyping(null);
    if (roomId) send({ type: 'join', roomId });
  }, [roomId, send]);

  const prepend = useCallback((older) => setMessages((list) => [...older, ...list]), []);
  return { status, messages, online, typing, error, clearError: () => setError(''), send, prepend };
}
