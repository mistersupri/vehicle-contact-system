import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const api = process.env.API_URL ?? 'http://localhost:4000';
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, host: true, proxy: { '/api': { target: api, ws: true, changeOrigin: false }, '/q': { target: api }, '/v': { target: api } } },
  build: { sourcemap: false, chunkSizeWarningLimit: 700 },
});
