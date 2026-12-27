# Real-time chat

Chat rooms with live messages, typing notices and an online list.

**Built with:** React 19, Vite, Node.js, Express 5, WebSockets (`ws`), SQLite (built into Node.js)

![Chat](docs/screenshot.png)

## Features

- Accounts, shared rooms, and saved history that loads in pages
- Messages, new rooms, typing notices and the online list arrive without refreshing
- Reconnects by itself after a lost connection and joins the same room again

## How the code works

The browser uses normal HTTP requests for login, rooms and old messages, and one WebSocket for everything live.

| Part | File | What it does |
| --- | --- | --- |
| Live messages | `server/src/socket.js` | Checks the login before the connection opens, then handles `join`, `message` and `typing`. |
| HTTP API | `server/src/http.js` | Register, log in, rooms and history. |
| Database | `server/src/store.js` | All the SQL, in small named functions. |
| Browser connection | `client/src/useChat.js` | A React hook that owns the WebSocket and the live state. |
| Screens | `client/src/Chat.jsx`, `client/src/App.jsx` | What you see. |

The path of one message:

1. `Chat.jsx` sends `{ type: "message", body }` over the socket.
2. The server checks the length and the sending speed, then saves the message.
3. It sends the saved message to everyone in that room, including the sender.
4. `useChat.js` adds it to the list, and React draws it.

Safety details:

- The session token is in an `httpOnly` cookie, and the database keeps only its hash.
- Browsers do not apply cross-site rules to WebSockets, so the server checks the `Origin` header itself.
- Each connection may send 10 messages at once, then one per second.
- React shows messages as plain text, so HTML in a message never runs.
- The server pings every 30 seconds and drops connections that do not answer.

## Run it

You need Node.js 22.13 or newer. There is no database to install.

```
npm install
npm run dev
```

Open http://localhost:5173 and create an account. Use a second browser to chat with yourself.

To run the built version on one port: `npm run build`, then `npm start`, then open http://localhost:4000. Settings are listed in `server/.env.example`.

## Tests

```
npm test
```

The tests start the real server and connect real WebSocket clients. The React client has no automated tests.

## Limits

- Runs as one server process. Several processes would need something like Redis to pass messages between them.
- Every logged-in user can see every room. There are no private rooms, and messages cannot be edited or deleted.
