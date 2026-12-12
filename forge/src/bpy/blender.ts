import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { type ForgeEnv, envInt, envStr } from '../env.ts';
import { FORGE_ROOT } from '../kit/manifest.ts';

export const BPY_DIR = join(FORGE_ROOT, 'bpy');
export const KIT_PY = join(BPY_DIR, 'kit.py');
export const DRIVER_PY = join(BPY_DIR, 'driver.py');
export const RENDER_PY = join(BPY_DIR, 'render.py');
export const KIT_API_TXT = join(BPY_DIR, 'kit-api.txt');

export type SandboxMode = 'unshare' | 'none';

export interface BlenderInfo {
  bin: string;
  source: 'BLENDER_BIN' | 'FORGE_BLENDER_BIN';
}

function isExecutable(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveBlender(env: ForgeEnv): BlenderInfo | null {
  for (const name of ['FORGE_BLENDER_BIN', 'BLENDER_BIN'] as const) {
    const raw = envStr(env, name, '');
    if (!raw) continue;
    const bin = resolve(raw);
    if (isExecutable(bin)) return { bin, source: name };
  }
  return null;
}

let sandboxProbe: SandboxMode | null = null;

export function probeSandbox(): SandboxMode {
  if (sandboxProbe) return sandboxProbe;
  try {
    const r = spawnSync('unshare', ['-rmn', 'true'], { stdio: 'ignore', timeout: 5000 });
    sandboxProbe = r.status === 0 ? 'unshare' : 'none';
  } catch {
    sandboxProbe = 'none';
  }
  return sandboxProbe;
}

export function sandboxMode(env: ForgeEnv): SandboxMode {
  const v = envStr(env, 'FORGE_BPY_SANDBOX', 'auto').toLowerCase();
  if (v === 'none' || v === 'off' || v === '0') return 'none';
  return probeSandbox();
}

export function unsandboxedAllowed(env: ForgeEnv): boolean {
  return envStr(env, 'FORGE_BPY_ALLOW_UNSANDBOXED', '') === '1';
}

export function sandboxRefusal(env: ForgeEnv, mode: SandboxMode = sandboxMode(env)): string | null {
  if (mode === 'unshare' || unsandboxedAllowed(env)) return null;
  return 'no sandbox for model-written Blender scripts (unshare -rmn is unavailable); set FORGE_BPY_ALLOW_UNSANDBOXED=1 only on a disposable machine';
}

export interface BlenderLimits {
  memMb: number;
  cpuS: number;
  fileMb: number;
}

let prlimitProbe: boolean | null = null;

export function hasPrlimit(): boolean {
  if (prlimitProbe === null) {
    try {
      prlimitProbe = spawnSync('prlimit', ['--version'], { stdio: 'ignore', timeout: 5000 }).status === 0;
    } catch {
      prlimitProbe = false;
    }
  }
  return prlimitProbe;
}

export function limitArgs(l: BlenderLimits): string[] {
  return [`--as=${l.memMb * 1024 * 1024}`, `--cpu=${l.cpuS}`, `--fsize=${l.fileMb * 1024 * 1024}`, '--core=0', '--'];
}

export class Semaphore {
  private active = 0;
  private readonly queue: (() => void)[] = [];
  readonly limit: number;
  constructor(limit: number) {
    this.limit = Math.max(1, limit);
  }
  get running(): number {
    return this.active;
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>(r => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

const blenderSems = new Map<number, Semaphore>();

export function blenderSemaphore(env: ForgeEnv): Semaphore {
  const n = envInt(env, 'FORGE_BPY_BLENDERS', 2, 1, 32);
  let s = blenderSems.get(n);
  if (!s) {
    s = new Semaphore(n);
    blenderSems.set(n, s);
  }
  return s;
}

export interface BlenderRun {
  code: number | null;
  log: string;
  ms: number;
  timedOut: boolean;
}

export interface BlenderRunOptions {
  bin: string;
  script: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  signal: AbortSignal;
  sandbox: SandboxMode;
  threads: number;
  limits?: BlenderLimits | null;
}

export function shq(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function isWithin(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export function hiddenHomeEntries(keep: readonly string[], home = homedir()): { dirs: string[]; files: string[] } {
  const dirs: string[] = [];
  const files: string[] = [];
  let names: string[];
  try {
    names = readdirSync(home);
  } catch {
    return { dirs, files };
  }
  for (const name of names) {
    const full = join(home, name);
    if (keep.some(k => isWithin(k, full) || isWithin(full, k))) continue;
    try {
      const st = lstatSync(full);
      if (st.isDirectory()) dirs.push(full);
      else if (st.isFile()) files.push(full);
    } catch {
      continue;
    }
  }
  return { dirs, files };
}

export function blenderCommand(o: Pick<BlenderRunOptions, 'bin' | 'script' | 'args' | 'cwd' | 'sandbox' | 'limits'>): { cmd: string; argv: string[]; env: Record<string, string> } {
  const blenderArgs = ['-b', '--factory-startup', '-noaudio', '--python-exit-code', '1', '--python', o.script, '--', ...o.args];
  const env: Record<string, string> = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: o.cwd, TMPDIR: o.cwd, LANG: 'C.UTF-8', PYTHONNOUSERSITE: '1' };
  const wrap = (cmd: string, argv: string[]) => (o.limits ? { cmd: 'prlimit', argv: [...limitArgs(o.limits), cmd, ...argv], env } : { cmd, argv, env });
  if (o.sandbox !== 'unshare') return wrap(o.bin, blenderArgs);
  const hide = hiddenHomeEntries([o.bin, o.script, o.cwd, BPY_DIR]);
  const mounts = [...hide.dirs.map(d => `mount -t tmpfs -o size=1m,mode=700 tmpfs ${shq(d)} 2>/dev/null`), ...hide.files.map(f => `mount --bind /dev/null ${shq(f)} 2>/dev/null`)];
  const script = [...mounts, 'exec "$0" "$@"'].join('; ');
  return wrap('unshare', ['-rmn', '--', 'sh', '-c', script, o.bin, ...blenderArgs]);
}

export function runBlender(o: BlenderRunOptions): Promise<BlenderRun> {
  return new Promise((resolveRun, reject) => {
    const { cmd, argv, env } = blenderCommand(o);
    env.OMP_NUM_THREADS = String(o.threads);
    const t0 = Date.now();
    const child = spawn(cmd, argv, { cwd: o.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let log = '';
    let timedOut = false;
    let settled = false;
    const append = (d: Buffer): void => {
      log += d.toString('utf8');
      if (log.length > 200_000) log = log.slice(-100_000);
    };
    const kill = (): void => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, o.timeoutMs);
    const onAbort = (): void => kill();
    o.signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', e => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      o.signal.removeEventListener('abort', onAbort);
      reject(e);
    });
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      o.signal.removeEventListener('abort', onAbort);
      if (o.signal.aborted) {
        reject(new Error('aborted'));
        return;
      }
      resolveRun({ code, log, ms: Date.now() - t0, timedOut });
    });
  });
}

export function makeWorkDir(env: ForgeEnv): { dir: string; cleanup: () => void } {
  const base = envStr(env, 'FORGE_BPY_WORKDIR', join(tmpdir(), 'forge-bpy'));
  if (!existsSync(base)) mkdirSync(base, { recursive: true, mode: 0o700 });
  let dir: string;
  try {
    dir = mkdtempSync(join(base, 'job-'));
  } catch {
    dir = mkdtempSync(join(tmpdir(), 'forge-bpy-job-'));
  }
  const keep = envStr(env, 'FORGE_BPY_KEEP', '') === '1';
  return {
    dir,
    cleanup: () => {
      if (!keep) rmSync(dir, { recursive: true, force: true });
    },
  };
}
