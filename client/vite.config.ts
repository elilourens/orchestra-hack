import { cpSync, createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';

const repo = resolve(import.meta.dirname, '..');
const mapsDir = join(repo, 'maps');
const MIME: Record<string, string> = {
  '.glb': 'model/gltf-binary',
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ktx2': 'image/ktx2',
};

function serveMaps(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  const url = (req.url ?? '').split('?')[0] ?? '';
  if (!url.startsWith('/maps/')) return next();
  const rel = normalize(decodeURIComponent(url.slice('/maps/'.length)));
  if (rel.startsWith('..') || rel.includes('\0')) {
    res.statusCode = 400;
    res.end();
    return;
  }
  const file = join(mapsDir, rel);
  if (!file.startsWith(mapsDir) || !existsSync(file) || !statSync(file).isFile()) {
    res.statusCode = 404;
    res.end();
    return;
  }
  res.setHeader('content-type', MIME[extname(file).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('content-length', String(statSync(file).size));
  res.setHeader('cache-control', 'no-cache');
  createReadStream(file).pipe(res);
}

function mapsPlugin(): Plugin {
  let outDir = '';
  return {
    name: 'oh-maps',
    configureServer(server) {
      server.middlewares.use(serveMaps);
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveMaps);
    },
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      if (!outDir || !existsSync(mapsDir)) return;
      cpSync(mapsDir, join(outDir, 'maps'), { recursive: true, filter: src => !src.endsWith('source.glb') });
    },
  };
}

const forgeUrl = process.env.FORGE_URL ?? 'http://127.0.0.1:8787';
const host = process.env.CLIENT_HOST ?? '127.0.0.1';
const proxy = { '/api/forge': { target: forgeUrl, changeOrigin: true } };

export default defineConfig({
  plugins: [mapsPlugin()],
  server: { host, port: Number(process.env.CLIENT_PORT ?? 5173), proxy, fs: { allow: [repo] } },
  preview: { host, port: Number(process.env.CLIENT_PORT ?? 4173), proxy },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      input: { main: resolve(import.meta.dirname, 'index.html'), harness: resolve(import.meta.dirname, 'harness.html'), ui: resolve(import.meta.dirname, 'ui.html'), play: resolve(import.meta.dirname, 'play.html'), range: resolve(import.meta.dirname, 'range.html'), bench: resolve(import.meta.dirname, 'bench.html') },
      output: {
        advancedChunks: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'three-addons', test: /[\\/]node_modules[\\/]three[\\/]examples[\\/]/, priority: 30 },
            { name: 'bvh', test: /[\\/]node_modules[\\/]three-mesh-bvh[\\/]/, priority: 20 },
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
});
