import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const root = import.meta.dirname;
const pages: Record<string, string> = { ui: resolve(root, 'ui.html') };
if (existsSync(resolve(root, 'index.html'))) pages.main = resolve(root, 'index.html');

export default defineConfig({
  root,
  server: {
    port: Number(process.env.CLIENT_PORT ?? 5173),
    strictPort: false,
    proxy: {
      '/api/forge': { target: process.env.FORGE_URL ?? 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
  build: {
    target: 'es2022',
    rollupOptions: { input: pages },
  },
});
