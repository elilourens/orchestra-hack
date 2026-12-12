import { type GeneratorStatus, TRI_BUDGET_MAX, TRI_BUDGET_MIN } from '@oh/shared';
import { classifyPrompt, deriveStats, rng, themeColors } from '../classify.ts';
import { conceptStatus } from '../concept/index.ts';
import { type ForgeEnv, envBool, envInt, envStr, scrubSecrets } from '../env.ts';
import { writeWeaponGlb } from '../geometry/glb.ts';
import { compose } from '../geometry/math.ts';
import { type Piece, mergeByMaterial, transformGeom } from '../geometry/mesh.ts';
import { sphere } from '../geometry/prims.ts';
import { DEFAULT_FAL_QUEUE_URL, DEFAULT_FAL_REST_URL, falImageTo3D, resolveFalEndpoint } from '../img3d/fal.ts';
import { normalizeGlb } from '../img3d/normalize.ts';
import { runFit } from '../kit/fit.ts';
import type { GeneratedWeapon, GeneratorContext, WeaponGenerator } from '../types.ts';
import { primitiveParts } from './primitives.ts';

export type Img3dSetting = 'fal' | 'off';

export const IMG3D_ENABLE_HINT = 'set FORGE_IMG3D=fal to enable';
export const DEFAULT_IMG3D_MODEL = 'trellis2';

export function img3dSetting(env: ForgeEnv): Img3dSetting {
  return envStr(env, 'FORGE_IMG3D', 'off').toLowerCase() === 'fal' ? 'fal' : 'off';
}

export function img3dTargetTris(env: ForgeEnv): number {
  return envInt(env, 'FORGE_IMG3D_TRIS', 8000, TRI_BUDGET_MIN, TRI_BUDGET_MAX);
}

export async function mockRawMesh(prompt: string): Promise<Uint8Array> {
  const traits = classifyPrompt(prompt);
  const r = rng(traits.seed ^ 0x2545f491);
  const pieces: Piece[] = primitiveParts(traits).flatMap(p => p.pieces);
  const tint = themeColors(traits.themes).accent ?? '#c0752a';
  for (let i = 0; i < 3; i++) {
    const s = sphere(0.03 + r() * 0.02, 96, 48);
    pieces.push({ mat: { role: 'accent', color: tint }, geom: transformGeom(s, compose([0, 0.05 + i * 0.02, -0.1 - i * 0.08], [0, 0, 0], [1, 0.8, 1.6])) });
  }
  const yaw = 70 + Math.round(r() * 40);
  const raw = pieces.map(p => ({ mat: p.mat, geom: transformGeom(p.geom, compose([0.3, 1.2, -0.4], [0, yaw, 0], [2.5, 2.5, 2.5])) }));
  return writeWeaponGlb(mergeByMaterial(raw), { name: 'raw', grip: [0, 0, 0], muzzle: [0, 0, 0] });
}

export const img3dGenerator: WeaponGenerator = {
  id: 'img3d-fal',
  concept: 'required',
  status(env: ForgeEnv, mock: boolean): GeneratorStatus {
    if (img3dSetting(env) === 'off') return { id: 'img3d-fal', available: false, mode: 'off', reason: mock || env.keys.fal ? IMG3D_ENABLE_HINT : `${IMG3D_ENABLE_HINT} (also needs FAL_KEY in forge.env)` };
    const concept = conceptStatus(env, mock);
    if (mock) {
      if (!concept.available) return { id: 'img3d-fal', available: false, mode: 'off', reason: `needs a concept image (${concept.reason})` };
      return { id: 'img3d-fal', available: true, mode: 'mock', reason: 'deterministic mock mesh (FORGE_MOCK=1)' };
    }
    if (!env.keys.fal) return { id: 'img3d-fal', available: false, mode: 'off', reason: 'no FAL_KEY in forge.env' };
    if (!concept.available) return { id: 'img3d-fal', available: false, mode: 'off', reason: `needs a concept image (${concept.reason})` };
    let model: string;
    try {
      model = resolveFalEndpoint(envStr(env, 'FORGE_IMG3D_MODEL', DEFAULT_IMG3D_MODEL)).id;
    } catch (e) {
      return { id: 'img3d-fal', available: false, mode: 'off', reason: (e as Error).message };
    }
    return { id: 'img3d-fal', available: true, mode: 'live', reason: `fal ${model} from a ${concept.provider} concept image` };
  },
  async generate(prompt: string, ctx: GeneratorContext): Promise<GeneratedWeapon> {
    const env = ctx.env;
    if (img3dSetting(env) === 'off') throw new Error(`img3d is off (${IMG3D_ENABLE_HINT})`);
    if (!ctx.concept) throw new Error('img3d needs a concept image and none is available');
    const traits = classifyPrompt(prompt);
    const stats = deriveStats(prompt, traits);
    const targetTris = img3dTargetTris(env);
    const t0 = Date.now();
    let raw: Uint8Array;
    let mode: 'live' | 'mock';
    let costUsd = 0;
    if (ctx.mock) {
      raw = await mockRawMesh(prompt);
      mode = 'mock';
      ctx.costs.record({ generator: 'img3d-fal', model: 'mock-img3d', mode: 'mock', usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
    } else {
      if (!env.keys.fal) throw new Error('no FAL_KEY in forge.env');
      const model = envStr(env, 'FORGE_IMG3D_MODEL', DEFAULT_IMG3D_MODEL);
      try {
        const res = await falImageTo3D(ctx.concept, {
          key: env.keys.fal,
          model,
          baseUrl: envStr(env, 'FORGE_FAL_QUEUE_URL', DEFAULT_FAL_QUEUE_URL),
          restUrl: envStr(env, 'FORGE_FAL_REST_URL', DEFAULT_FAL_REST_URL),
          upload: envBool(env, 'FORGE_FAL_UPLOAD', true),
          timeoutMs: envInt(env, 'FORGE_IMG3D_TIMEOUT_MS', 240000, 10000, 900000),
          pollMs: envInt(env, 'FORGE_IMG3D_POLL_MS', 2000, 100, 30000),
          retries: envInt(env, 'FORGE_IMG3D_RETRIES', 1, 0, 3),
          faceTarget: targetTris,
          signal: ctx.signal,
          log: ctx.log,
        });
        raw = res.glb;
        costUsd = res.costUsd;
        mode = 'live';
        ctx.costs.record({ generator: 'img3d-fal', model: res.model, mode: 'live', usd: res.costUsd, ms: res.ms, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
      } catch (e) {
        const msg = scrubSecrets((e as Error).message ?? String(e), env).slice(0, 300);
        ctx.costs.record({ generator: 'img3d-fal', model, mode: 'live', usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: false, note: msg });
        throw new Error(msg, { cause: e });
      }
    }
    const norm = await normalizeGlb(raw, { weaponClass: stats.weaponClass, targetTris, tint: themeColors(traits.themes).primary ?? '#8a8f99' });
    ctx.log(`img3d: ${norm.trisBefore} raw tris, ${norm.pose}`);
    const fitTris = norm.pieces.reduce((n, p) => n + p.geom.idx.length / 3, 0);
    ctx.log(`img3d: decimated ${norm.trisBefore} -> ${fitTris} tris (target ${targetTris})`);
    const fit = await runFit([{ id: 'mesh', slot: 'body', parent: undefined, pieces: norm.pieces }], { weaponClass: stats.weaponClass, snap: false, normalizeFrame: false, triBudget: TRI_BUDGET_MAX });
    const glb = await writeWeaponGlb(fit.groups, { name: stats.name, grip: fit.attach.grip, muzzle: fit.attach.muzzle });
    return { glb, rawStats: stats, tris: fit.report.tris, attach: fit.attach, fit: fit.report, mode, costUsd, conceptUsed: true };
  },
};
