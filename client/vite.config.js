import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// During development the browser talks to Vite only, and Vite passes API calls to the server.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:4000', '/ws': { target: 'ws://localhost:4000', ws: true } } },
});
