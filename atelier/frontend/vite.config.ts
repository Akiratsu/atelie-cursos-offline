import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss()],
  base: command === 'build' ? '/static/spa/' : '/',
  build: {
    outDir: path.resolve(__dirname, '../static/spa'),
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8766',
      '/arquivo': 'http://127.0.0.1:8766',
      '/aula': 'http://127.0.0.1:8766',
      '/admin/curso': 'http://127.0.0.1:8766',
    },
  },
}));
