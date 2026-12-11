import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // S1·跨栈单源：前端直接读取 shared 源码，不依赖 shared 的构建产物（零构建耦合）。
      '@cia/shared': fileURLToPath(new URL('../shared/src/domain-constants.ts', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:3001',
        ws: true,
      },
      '/reports': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
