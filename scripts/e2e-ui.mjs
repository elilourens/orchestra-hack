#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { callReducer, findSpacetime, freePort, publishLocal, startLocal, stopChild, waitReady } from './lib/spacetime.mjs';
import { randomBytes } from 'node:crypto';

const root = resolve(import.meta.dirname, '..');
const shots = process.env.UI_SHOTS_DIR || join(homedir(), 'orchestra-hack-e2e', 'ui');
const tmp = mkdtempSync(join(tmpdir(), 'oh-e2e-ui-'));
const emptyEnvDir = join(tmp, 'no-keys');
mkdirSync(emptyEnvDir, { recursive: true });
const children = [];
let exiting = false;

function log(msg) {
  console.log(`e2e:ui: ${msg}`);
}

function safeEnv(extra) {
  const env = { ...process.env, ...extra };
  for (const k of ['ANTHROPIC_API_KEY', 'FAL_KEY', 'OPENAI_API_KEY', 'BLENDKIT_API_KEY']) delete env[k];
  return env;
}

function start(name, cmd, args, opts) {
  const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'] });
  const buf = [];
  const keep = d => {
    buf.push(d.toString());
    if (buf.length > 200) buf.shift();
    if (process.env.E2E_UI_VERBOSE) process.stdout.write(`[${name}] ${d}`);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  child.on('exit', code => {
    if (!exiting && code !== 0 && code !== null) {
      console.error(`e2e:ui: ${name} exited with ${code}\n${buf.join('')}`);
    }
  });
  children.push(child);
  return child;
}

async function waitHttp(url, timeoutMs, child) {
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < timeoutMs) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) throw new Error(`${url} not ready: its process exited`);
    try {
      const res = await fetch(url);
      if (res.ok) return res;
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = e.message;
    }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`${url} not ready: ${last}`);
}

async function cleanup() {
  exiting = true;
  await Promise.all(children.map(c => stopChild(c, 4000)));
  rmSync(tmp, { recursive: true, force: true });
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    cleanup().finally(() => process.exit(130));
  });
}

let status = 1;
try {
  mkdirSync(shots, { recursive: true });
  if (process.argv.length <= 2) for (const f of readdirSync(shots)) if (f.endsWith('.png')) rmSync(join(shots, f));

  const receiptKey = randomBytes(32).toString('hex');
  const forgePort = await freePort();
  const forge = start('forge', process.execPath, ['src/main.ts'], {
    cwd: join(root, 'forge'),
    env: safeEnv({
      PW_ENV_DIR: emptyEnvDir,
      FORGE_KIT_LIVE: '0',
      FORGE_MOCK: '1',
      FORGE_COST_LOG: join(tmp, 'cost.jsonl'),
      FORGE_HOST: '127.0.0.1',
      FORGE_PORT: String(forgePort),
      FORGE_RECEIPT_KEY: receiptKey,
    }),
  });
  const forgeUrl = `http://127.0.0.1:${forgePort}`;
  const health = await (await waitHttp(`${forgeUrl}/api/forge/health`, 30000, forge)).json();
  const kit = (health.generators || []).find(g => g.id === 'kit');
  const live = (health.generators || []).filter(g => g.mode === 'live');
  if (health.mock !== true || !kit || kit.mode !== 'mock' || live.length > 0) {
    throw new Error(`forge is not fully mocked (mock=${health.mock}, kit=${kit && kit.mode}, live=${live.map(g => g.id).join(',')}); refusing to run`);
  }
  log(`forge mock on ${forgeUrl}`);

  const clientPort = await freePort();
  const viteBin = join(root, 'client', 'node_modules', '.bin', 'vite');
  const vite = start('vite', viteBin, ['--host', '127.0.0.1', '--port', String(clientPort), '--strictPort', '--bypass-lock'], {
    cwd: join(root, 'client'),
    env: safeEnv({ FORGE_URL: forgeUrl }),
  });
  const baseUrl = `http://127.0.0.1:${clientPort}`;
  await waitHttp(`${baseUrl}/ui.html`, 60000, vite);
  await waitHttp(`${baseUrl}/api/forge/health`, 10000);
  log(`client on ${baseUrl}, screenshots to ${shots}`);

  const liveEnv = {};
  let haveCli = false;
  try {
    findSpacetime();
    haveCli = true;
  } catch {
    haveCli = false;
  }
  if (process.env.E2E_UI_LIVE === '0') log('live SpacetimeDB checks off (E2E_UI_LIVE=0)');
  else if (!haveCli) log('live SpacetimeDB checks skipped: no spacetime CLI (install SpacetimeDB 2.10.2 to run them)');
  else {
    const stdbPort = await freePort();
    const stdb = startLocal({ port: stdbPort, dataDir: join(tmp, 'stdb') });
    children.push(stdb);
    await waitReady(stdbPort);
    await publishLocal({ port: stdbPort, db: 'cw-ui', modulePath: join(root, 'server') });
    await callReducer({ port: stdbPort, db: 'cw-ui', reducer: 'set_forge_key', args: [receiptKey] });
    await callReducer({ port: stdbPort, db: 'cw-ui', reducer: 'set_crate_config', args: [0] });
    liveEnv.STDB_URL = `ws://127.0.0.1:${stdbPort}`;
    liveEnv.STDB_DB = 'cw-ui';
    log(`local SpacetimeDB on 127.0.0.1:${stdbPort} with the server module published as cw-ui`);
  }

  const pwBin = join(root, 'node_modules', '.bin', 'playwright');
  const extra = process.argv.slice(2);
  status = await new Promise(res => {
    const child = spawn(pwBin, ['test', '-c', 'client/e2e-ui/playwright.config.ts', ...extra], {
      cwd: root,
      env: safeEnv({ BASE_URL: baseUrl, UI_SHOTS_DIR: shots, FORGE_URL: forgeUrl, ...liveEnv }),
      stdio: 'inherit',
    });
    children.push(child);
    child.on('exit', code => res(code ?? 1));
  });
  const n = readdirSync(shots).filter(f => f.endsWith('.png')).length;
  log(`${status === 0 ? 'passed' : 'FAILED'}; ${n} screenshot(s) in ${shots}`);
} catch (e) {
  console.error(`e2e:ui: ${e.message}`);
} finally {
  await cleanup();
}
process.exit(status);
