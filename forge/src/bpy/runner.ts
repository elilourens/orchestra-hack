import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AssetKind } from '@oh/shared';
import { type ForgeEnv, envInt } from '../env.ts';
import { type BlenderLimits, type SandboxMode, DRIVER_PY, KIT_PY, RENDER_PY, blenderSemaphore, hasPrlimit, makeWorkDir, runBlender, sandboxMode, sandboxRefusal } from './blender.ts';
import type { RenderImage } from './judge.ts';

export interface DriverResult {
  ok: boolean;
  error?: string;
  traceback?: string;
  warnings: string[];
  stats: Record<string, unknown>;
  sockets: Record<string, number[]>;
  kind?: string;
}

export interface BuildOutcome {
  ok: boolean;
  error: string;
  traceback: string;
  glb: Uint8Array | null;
  result: DriverResult | null;
  ms: number;
}

export interface BlenderRunner {
  build(code: string, kind: AssetKind, signal: AbortSignal): Promise<BuildOutcome>;
  render(glb: Uint8Array, views: readonly string[], signal: AbortSignal): Promise<RenderImage[]>;
}

export const TRI_LIMITS: Record<AssetKind, { max: number; target: number }> = {
  weapon: { max: 8000, target: 7600 },
  character: { max: 9600, target: 9200 },
};

export function parseDriverResult(text: string): DriverResult | null {
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    return {
      ok: o.ok === true,
      ...(typeof o.error === 'string' ? { error: o.error } : {}),
      ...(typeof o.traceback === 'string' ? { traceback: o.traceback } : {}),
      warnings: Array.isArray(o.warnings) ? o.warnings.filter((w): w is string => typeof w === 'string') : [],
      stats: o.stats && typeof o.stats === 'object' ? (o.stats as Record<string, unknown>) : {},
      sockets: o.sockets && typeof o.sockets === 'object' ? (o.sockets as Record<string, number[]>) : {},
      ...(typeof o.kind === 'string' ? { kind: o.kind } : {}),
    };
  } catch {
    return null;
  }
}

export function blenderRunner(bin: string, env: ForgeEnv, sandbox: SandboxMode = sandboxMode(env)): BlenderRunner {
  const timeoutMs = envInt(env, 'FORGE_BPY_TIMEOUT_MS', 300_000, 5_000, 1_800_000);
  const threads = envInt(env, 'FORGE_BPY_THREADS', 4, 1, 64);
  const size = envInt(env, 'FORGE_BPY_RENDER_SIZE', 384, 128, 1024);
  const samples = envInt(env, 'FORGE_BPY_RENDER_SAMPLES', 24, 4, 256);
  const sem = blenderSemaphore(env);
  const limits: BlenderLimits | null = hasPrlimit() ? { memMb: envInt(env, 'FORGE_BPY_MEM_MB', 8192, 512, 65536), cpuS: Math.ceil(timeoutMs / 1000) * Math.max(1, threads), fileMb: envInt(env, 'FORGE_BPY_FILE_MB', 64, 1, 1024) } : null;
  const maxOut = envInt(env, 'FORGE_BPY_MAX_OUTPUT_MB', 16, 1, 256) * 1024 * 1024;
  const refusal = sandboxRefusal(env, sandbox);
  const readBounded = (f: string): Uint8Array | null => (statSync(f).size <= maxOut ? new Uint8Array(readFileSync(f)) : null);
  return {
    build(code, kind, signal) {
      if (refusal) return Promise.resolve({ ok: false, error: refusal, traceback: '', glb: null, result: null, ms: 0 });
      return sem.run(async () => {
        const wd = makeWorkDir(env);
        try {
          const out = join(wd.dir, 'out');
          writeFileSync(join(wd.dir, 'script.py'), code);
          const lim = TRI_LIMITS[kind];
          const job = { script: join(wd.dir, 'script.py'), out, kit: KIT_PY, kind, threads, triMax: lim.max, triTarget: lim.target, texColor: 512, texAux: 256 };
          writeFileSync(join(wd.dir, 'job.json'), JSON.stringify(job));
          const run = await runBlender({ bin, script: DRIVER_PY, args: [join(wd.dir, 'job.json')], cwd: wd.dir, timeoutMs, signal, sandbox, threads, limits });
          const rp = join(out, 'result.json');
          if (run.timedOut) return { ok: false, error: `timeout: the script took longer than ${Math.round(timeoutMs / 1000)} s in Blender`, traceback: '', glb: null, result: null, ms: run.ms };
          const result = existsSync(rp) ? parseDriverResult(readFileSync(rp, 'utf8')) : null;
          if (!result) return { ok: false, error: 'Blender crashed before writing a result', traceback: run.log.slice(-3000), glb: null, result: null, ms: run.ms };
          const gp = join(out, 'model.glb');
          if (!result.ok || !existsSync(gp)) return { ok: false, error: result.error ?? 'export failed', traceback: result.traceback ?? '', glb: null, result, ms: run.ms };
          const glb = readBounded(gp);
          if (!glb) return { ok: false, error: `model.glb is larger than ${maxOut} bytes`, traceback: '', glb: null, result, ms: run.ms };
          return { ok: true, error: '', traceback: '', glb, result, ms: run.ms };
        } finally {
          wd.cleanup();
        }
      });
    },
    render(glb, views, signal) {
      if (refusal) return Promise.resolve([]);
      return sem.run(async () => {
        const wd = makeWorkDir(env);
        try {
          const gp = join(wd.dir, 'model.glb');
          writeFileSync(gp, glb);
          await runBlender({ bin, script: RENDER_PY, args: [gp, wd.dir, String(size), String(threads), views.join(','), String(samples)], cwd: wd.dir, timeoutMs, signal, sandbox, threads, limits });
          const out: RenderImage[] = [];
          for (const v of views) {
            const f = join(wd.dir, `${v}.jpg`);
            const data = existsSync(f) ? readBounded(f) : null;
            if (data) out.push({ view: v, mime: 'image/jpeg', data });
          }
          return out;
        } finally {
          wd.cleanup();
        }
      });
    },
  };
}
