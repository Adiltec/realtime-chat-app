import { createChatServer } from './server.js';

const port = Number(process.env.PORT ?? 4000);
const chat = createChatServer({
  dbFile: process.env.DB_FILE ?? 'chat.db',
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://localhost:4000').split(',').map((o) => o.trim()),
  secureCookies: process.env.SECURE_COOKIES === 'true',
});
chat.server.listen(port, () => console.log(`Chat server is running on http://localhost:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => chat.close().then(() => process.exit(0)));
