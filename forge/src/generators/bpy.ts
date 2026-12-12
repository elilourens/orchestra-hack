import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { type GeneratorStatus, type WeaponAttach, TRI_BUDGET_MAX } from '@oh/shared';
import { classifyPrompt, deriveStats } from '../classify.ts';
import { type ForgeEnv, envInt, envStr, scrubSecrets } from '../env.ts';
import { isGlb, readGlbPrimitives, writeWeaponGlb } from '../geometry/glb.ts';
import { linearToSrgb, rgbToHex } from '../geometry/color.ts';
import { type MaterialGroup, groupsTris, mergeByMaterial } from '../geometry/mesh.ts';
import { decimateGroups } from '../geometry/simplify.ts';
import type { GeneratedWeapon, GeneratorContext, WeaponGenerator } from '../types.ts';

export interface BpyOutput {
  glbPath: string;
  stats: unknown;
  attach: WeaponAttach | null;
}

function vec3(v: unknown): [number, number, number] | null {
  return Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1], v[2]] : null;
}

export function parseBpyOutput(stdout: string): BpyOutput {
  const lines = stdout.trim().split(/\r?\n/).reverse();
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const o = JSON.parse(t) as Record<string, unknown>;
      if (typeof o.glbPath !== 'string' || !o.glbPath) continue;
      const a = o.attach && typeof o.attach === 'object' ? (o.attach as Record<string, unknown>) : null;
      const grip = a ? vec3(a.grip) : null;
      const muzzle = a ? vec3(a.muzzle) : null;
      return { glbPath: o.glbPath, stats: o.stats ?? null, attach: grip && muzzle ? { grip, muzzle } : null };
    } catch {
      continue;
    }
  }
  throw new Error('bpy command printed no JSON line with "glbPath"');
}

export function runBpyCommand(cmd: string, input: { prompt: string; triBudget: number }, timeoutMs: number, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, { shell: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let done = false;
    const finish = (e: Error | null, v?: string): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (e) reject(e);
      else resolve(v ?? '');
    };
    const onAbort = (): void => {
      child.kill('SIGKILL');
      finish(new Error('aborted'));
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error(`bpy command timed out after ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d: Buffer) => {
      if (out.length < 1_000_000) out += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      if (err.length < 20_000) err += d.toString('utf8');
    });
    child.on('error', e => finish(e));
    child.on('close', code => {
      if (code === 0) finish(null, out);
      else finish(new Error(`bpy command exited with ${code}: ${err.trim().split('\n').slice(-3).join(' ').slice(0, 300)}`));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(JSON.stringify(input));
  });
}

export async function glbToGroups(bytes: Uint8Array): Promise<MaterialGroup[]> {
  const prims = await readGlbPrimitives(bytes);
  return mergeByMaterial(
    prims.map(p => ({
      mat: { role: 'primary' as const, color: rgbToHex([linearToSrgb(p.baseColor[0]), linearToSrgb(p.baseColor[1]), linearToSrgb(p.baseColor[2])]) },
      geom: { pos: p.pos, idx: p.idx },
    })),
  );
}

export const bpyGenerator: WeaponGenerator = {
  id: 'bpy',
  concept: 'none',
  status(env: ForgeEnv, _mock: boolean): GeneratorStatus {
    const cmd = envStr(env, 'FORGE_BPY_CMD', '');
    if (!cmd) return { id: 'bpy', available: false, mode: 'off', reason: 'not configured (set FORGE_BPY_CMD)' };
    return { id: 'bpy', available: true, mode: 'live', reason: 'external command (FORGE_BPY_CMD)' };
  },
  async generate(prompt: string, ctx: GeneratorContext): Promise<GeneratedWeapon> {
    const cmd = envStr(ctx.env, 'FORGE_BPY_CMD', '');
    if (!cmd) throw new Error('bpy generator is not configured');
    const t0 = Date.now();
    const triBudget = TRI_BUDGET_MAX;
    ctx.log('bpy: running the external command');
    let stdout: string;
    try {
      stdout = await runBpyCommand(cmd, { prompt, triBudget }, envInt(ctx.env, 'FORGE_BPY_TIMEOUT_MS', 180000, 1000, 1800000), ctx.signal);
    } catch (e) {
      throw new Error(scrubSecrets((e as Error).message, ctx.env), { cause: e });
    }
    const out = parseBpyOutput(stdout);
    const bytes = new Uint8Array(await readFile(out.glbPath));
    if (!isGlb(bytes)) throw new Error('bpy output is not a GLB');
    const traits = classifyPrompt(prompt);
    const stats = deriveStats(prompt, traits, out.stats);
    let groups = await glbToGroups(bytes);
    if (groupsTris(groups) > triBudget) groups = await decimateGroups(groups, triBudget);
    const attach: WeaponAttach = out.attach ?? { grip: [0, 0, 0], muzzle: [0, 0, -0.5] };
    const glb = await writeWeaponGlb(groups, { name: stats.name, grip: attach.grip, muzzle: attach.muzzle });
    ctx.costs.record({ generator: 'bpy', model: 'external', mode: 'live', usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
    return { glb, rawStats: stats, tris: groupsTris(groups), attach, fit: null, mode: 'live', costUsd: 0, conceptUsed: false };
  },
};
