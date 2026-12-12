import { spawn, execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

const EXE = process.platform === 'win32' ? 'spacetime.exe' : 'spacetime';

export function findSpacetime() {
  if (process.env.SPACETIME_BIN && existsSync(process.env.SPACETIME_BIN)) return process.env.SPACETIME_BIN;
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, EXE);
    if (existsSync(p)) return p;
  }
  const local = join(homedir(), '.local', 'bin', EXE);
  if (existsSync(local)) return local;
  throw new Error('spacetime CLI not found on PATH or in ~/.local/bin (install SpacetimeDB 2.10.2)');
}

export function serverUrl(port) {
  return `http://127.0.0.1:${port}`;
}

function assertLocal(server) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(server)) throw new Error(`refusing non-local SpacetimeDB server ${server}`);
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

export function run(args, opts = {}) {
  const bin = findSpacetime();
  return new Promise((resolve, reject) => {
    execFile(bin, args, { cwd: opts.cwd, env: { ...process.env, ...(opts.env || {}) }, maxBuffer: 64 * 1024 * 1024, timeout: opts.timeout ?? 300000 }, (err, stdout, stderr) => {
      if (err) {
        const e = new Error(`spacetime ${args[0]} failed: ${stderr || stdout || err.message}`);
        e.stdout = stdout;
        e.stderr = stderr;
        reject(e);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

export function startLocal({ port, dataDir, logStream }) {
  mkdirSync(dataDir, { recursive: true });
  const bin = findSpacetime();
  const child = spawn(bin, ['start', '--listen-addr', `127.0.0.1:${port}`, '--data-dir', dataDir, '--non-interactive'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });
  if (logStream) {
    child.stdout.pipe(logStream, { end: false });
    child.stderr.pipe(logStream, { end: false });
  } else {
    child.stdout.resume();
    child.stderr.resume();
  }
  return child;
}

export async function waitReady(port, timeoutMs = 60000) {
  const start = Date.now();
  let last = '';
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${serverUrl(port)}/v1/ping`);
      if (res.ok) return;
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = e.message;
    }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`SpacetimeDB on port ${port} not ready: ${last}`);
}

export async function publishLocal({ port, db, modulePath, clear = false }) {
  const server = serverUrl(port);
  assertLocal(server);
  const args = ['publish', '--server', server, '--module-path', modulePath, '--yes'];
  if (clear) args.push('--delete-data=always');
  args.push(db);
  return run(args);
}

export async function callReducer({ port, db, reducer, args = [] }) {
  const server = serverUrl(port);
  assertLocal(server);
  return run(['call', '--server', server, '--yes', db, reducer, ...args.map(a => (typeof a === 'string' ? a : JSON.stringify(a)))]);
}

export async function configureForgeKey({ port, db }) {
  const key = randomBytes(32).toString('hex');
  await callReducer({ port, db, reducer: 'set_forge_key', args: [key] });
  return key;
}

function unwrap(v, type) {
  const product = type && type.Product;
  if (product && Array.isArray(v) && product.elements.length === 1) {
    const name = product.elements[0].name && product.elements[0].name.some;
    if (typeof name === 'string' && name.startsWith('__')) return v[0];
  }
  return v;
}

export function parseSqlJson(text) {
  const start = text.indexOf('[');
  if (start < 0) return [];
  const results = JSON.parse(text.slice(start));
  const out = [];
  for (const r of results) {
    const els = r.schema.elements;
    for (const row of r.rows) {
      const obj = {};
      els.forEach((el, i) => {
        const key = (el.name && el.name.some) || `col${i}`;
        obj[key] = unwrap(row[i], el.algebraic_type);
      });
      out.push(obj);
    }
  }
  return out;
}

export async function sql({ port, db, query }) {
  const server = serverUrl(port);
  assertLocal(server);
  const { stdout } = await run(['sql', '--server', server, '--format', 'json', db, query]);
  return parseSqlJson(stdout);
}

export async function generateBindings({ outDir, modulePath }) {
  return run(['generate', '--lang', 'typescript', '--out-dir', outDir, '--module-path', modulePath, '--yes']);
}

export async function stopChild(child, timeoutMs = 8000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    const t = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        resolve();
      }
    }, timeoutMs);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(t);
      resolve();
    }
  });
}
