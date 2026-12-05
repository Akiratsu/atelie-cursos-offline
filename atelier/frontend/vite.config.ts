import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const backend = process.env.ATELIER_API_URL || 'http://127.0.0.1:8765';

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
      '/api': backend,
      '/arquivo': backend,
      '/aula': backend,
      '/admin/curso': backend,
    },
  },
}));
