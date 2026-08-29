import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/** Headers para SharedArrayBuffer → Stockfish multi-thread. */
const isolamento = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp'
};

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    headers: isolamento,
    proxy: {
      '/api': 'http://127.0.0.1:3001',
      '/agent': 'http://127.0.0.1:3001'
    }
  },
  preview: {
    headers: isolamento
  },
  build: {
    target: 'es2022',
    sourcemap: true
  },
  worker: {
    format: 'es'
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    css: true
  }
});
