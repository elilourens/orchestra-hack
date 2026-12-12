import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { join, resolve } from 'node:path';

export const repoRoot = resolve(import.meta.dirname, '..', '..');

export function binPath(pkgDir, name) {
  return join(repoRoot, pkgDir, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
}

export function startProc(name, cmd, args, { cwd = repoRoot, env = {}, logFile = null, onLine = null } = {}) {
  const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = logFile ? createWriteStream(logFile, { flags: 'a' }) : null;
  const handle = stream => {
    let buf = '';
    stream.on('data', chunk => {
      buf += chunk.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (log) log.write(`[${name}] ${line}\n`);
        if (onLine) onLine(line);
      }
    });
  };
  handle(child.stdout);
  handle(child.stderr);
  child.on('exit', () => log?.end());
  child.procName = name;
  return child;
}

export function runProc(name, cmd, args, opts = {}) {
  return new Promise((resolvePromise, reject) => {
    const lines = [];
    const child = startProc(name, cmd, args, { ...opts, onLine: l => lines.push(l) });
    child.on('error', reject);
    child.on('exit', code => {
      if (code === 0) resolvePromise(lines);
      else reject(new Error(`${name} exited with ${code}: ${lines.slice(-20).join('\n')}`));
    });
  });
}

export async function waitHttp(url, timeoutMs = 60000, accept = r => r.ok) {
  const start = Date.now();
  let last = '';
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (accept(r)) return r;
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = e.message;
    }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`timed out waiting for ${url}: ${last}`);
}

export async function stopProc(child, timeoutMs = 8000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(done => {
    const t = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        done();
      }
    }, timeoutMs);
    child.once('exit', () => {
      clearTimeout(t);
      done();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(t);
      done();
    }
  });
}
