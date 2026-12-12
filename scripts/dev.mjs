#!/usr/bin/env node
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { configureForgeKey, freePort, publishLocal, startLocal, stopChild, waitReady } from './lib/spacetime.mjs';
import { repoRoot, runProc, startProc, stopProc, waitHttp } from './lib/procs.mjs';

const { values: flags } = parseArgs({
  options: {
    clear: { type: 'boolean', default: false },
    mock: { type: 'boolean', default: false },
    host: { type: 'string', default: process.env.CLIENT_HOST ?? '127.0.0.1' },
  },
});

const DB = process.env.OH_DB ?? 'orchestra-hack';

function portFree(port) {
  return new Promise(resolve => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function pickPort(preferred) {
  return (await portFree(preferred)) ? preferred : freePort();
}

const children = [];
let stdb = null;
let stopping = false;

async function shutdown(code) {
  if (stopping) return;
  stopping = true;
  console.log('dev: shutting down');
  for (const c of children.reverse()) await stopProc(c).catch(() => undefined);
  if (stdb) await stopChild(stdb).catch(() => undefined);
  process.exit(code);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

function prefixed(name) {
  return line => console.log(`[${name}] ${line}`);
}

try {
  await runProc('sync-maps', process.execPath, ['scripts/sync-maps.mjs']);
  const stdbPort = await pickPort(Number(process.env.OH_STDB_PORT ?? 3000));
  const dataDir = join(repoRoot, '.cache', 'spacetime');
  mkdirSync(dataDir, { recursive: true });
  stdb = startLocal({ port: stdbPort, dataDir });
  stdb.on('exit', code => {
    if (!stopping) {
      console.error(`dev: spacetime exited (${code})`);
      void shutdown(1);
    }
  });
  await waitReady(stdbPort);
  await publishLocal({ port: stdbPort, db: DB, modulePath: join(repoRoot, 'server'), clear: flags.clear });
  const receiptKey = await configureForgeKey({ port: stdbPort, db: DB });
  console.log(`dev: SpacetimeDB on ws://127.0.0.1:${stdbPort}, module published as ${DB}, forge receipt key configured`);

  const forgePort = await pickPort(Number(process.env.FORGE_PORT ?? 8787));
  const forgeEnv = { FORGE_PORT: String(forgePort), FORGE_HOST: '127.0.0.1', FORGE_RECEIPT_KEY: receiptKey };
  if (flags.mock) forgeEnv.FORGE_MOCK = '1';
  const forge = startProc('forge', process.execPath, ['forge/src/main.ts'], { env: forgeEnv, onLine: prefixed('forge') });
  children.push(forge);
  await waitHttp(`http://127.0.0.1:${forgePort}/api/forge/health`, 30000);

  const clientPort = await pickPort(Number(process.env.CLIENT_PORT ?? 5173));
  const viteJs = join(repoRoot, 'client', 'node_modules', 'vite', 'bin', 'vite.js');
  const vite = startProc('client', process.execPath, [viteJs, '--port', String(clientPort), '--strictPort', '--host', flags.host], {
    cwd: join(repoRoot, 'client'),
    env: { FORGE_URL: `http://127.0.0.1:${forgePort}`, VITE_STDB_URL: `ws://127.0.0.1:${stdbPort}`, VITE_STDB_DB: DB, CLIENT_HOST: flags.host },
    onLine: prefixed('client'),
  });
  children.push(vite);
  for (const c of children) {
    c.on('exit', code => {
      if (!stopping) {
        console.error(`dev: ${c.procName} exited (${code})`);
        void shutdown(1);
      }
    });
  }
  await waitHttp(`http://127.0.0.1:${clientPort}/`, 60000);
  console.log(`dev: ready, open http://${flags.host === '0.0.0.0' ? '127.0.0.1' : flags.host}:${clientPort}/ (Ctrl+C stops everything)`);
} catch (e) {
  console.error(`dev: ${e instanceof Error ? e.message : e}`);
  await shutdown(1);
}
