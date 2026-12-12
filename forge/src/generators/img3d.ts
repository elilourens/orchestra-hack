import { type GeneratorStatus, TRI_BUDGET_MAX, TRI_BUDGET_MIN } from '@oh/shared';
import { classifyPrompt, deriveStats, rng, themeColors } from '../classify.ts';
import { conceptStatus } from '../concept/index.ts';
import { type ForgeEnv, envBool, envInt, envStr, scrubSecrets } from '../env.ts';
import { writeWeaponGlb } from '../geometry/glb.ts';
import { compose } from '../geometry/math.ts';
import { type Piece, mergeByMaterial, transformGeom } from '../geometry/mesh.ts';
import { sphere } from '../geometry/prims.ts';
import { DEFAULT_FAL_QUEUE_URL, DEFAULT_FAL_REST_URL, falImageTo3D, resolveFalEndpoint } from '../img3d/fal.ts';
import { IMG3D_LENGTHS, normalizeGlb } from '../img3d/normalize.ts';
import { FAL_MESH_DEFAULTS, FAL_MESH_ENDPOINTS, type FalMeshClient, type FalMeshEndpointKey, FalMeshError, type FalMeshResult, falMeshClient, generateFalMesh, generateFalMeshWithFallback } from '../img3d/falMesh.ts';
import { checkAsset, inspectGlb } from '../bpy/checks.ts';
import { postprocessGlb } from '../bpy/post.ts';
import { loggedSpend } from '../costlog.ts';
import { bpyMockOutput, spendCap } from './bpy.ts';
import { runFit } from '../kit/fit.ts';
import type { GeneratedWeapon, GeneratorContext, WeaponGenerator } from '../types.ts';
import { primitiveParts } from './primitives.ts';

export type Img3dSetting = 'fal' | 'off';

export const IMG3D_ENABLE_HINT = 'set FORGE_IMG3D=fal to enable';
export const DEFAULT_IMG3D_MODEL = 'rodin-fast';

export const FAL_MESH_ALIASES: Record<string, FalMeshEndpointKey> = {
  'rodin-fast': 'rodinFast',
  rodin: 'rodinFast',
  'hunyuan-pro': 'hunyuanPro',
  lowpoly: 'lowPoly',
  meshy: 'meshyT25',
};

export function falMeshKey(model: string): FalMeshEndpointKey | null {
  const m = model.trim();
  const alias = FAL_MESH_ALIASES[m];
  if (alias) return alias;
  const hit = Object.values(FAL_MESH_ENDPOINTS).find(e => e.id === m || e.key === m);
  return hit ? hit.key : null;
}

export function img3dModelLabel(model: string): string {
  const k = falMeshKey(model);
  return k ? FAL_MESH_ENDPOINTS[k].id : resolveFalEndpoint(model).id;
}

const MELEE_WORDS = /\b(hammer|axe|sword|blade|mace|club|machete|katana|spear|staff|scythe|bat|crowbar|knife|dagger|cleaver)\b/i;

export interface Img3dGeneratorOptions {
  falClient?: (key: string) => FalMeshClient;
  fetch?: typeof fetch;
}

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

export function createImg3dGenerator(o: Img3dGeneratorOptions = {}): WeaponGenerator {
  return {
  id: 'img3d-fal',
  concept: 'required',
  kinds: ['weapon', 'character'],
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
      model = img3dModelLabel(envStr(env, 'FORGE_IMG3D_MODEL', DEFAULT_IMG3D_MODEL));
    } catch (e) {
      return { id: 'img3d-fal', available: false, mode: 'off', reason: (e as Error).message };
    }
    return { id: 'img3d-fal', available: true, mode: 'live', reason: `fal ${model} from a ${concept.provider} concept image` };
  },
  async generate(prompt: string, ctx: GeneratorContext): Promise<GeneratedWeapon> {
    const env = ctx.env;
    if (img3dSetting(env) === 'off') throw new Error(`img3d is off (${IMG3D_ENABLE_HINT})`);
    if (!ctx.concept) throw new Error('img3d needs a concept image and none is available');
    if (ctx.kind === 'character') {
      if (ctx.mock) {
        ctx.costs.record({ generator: 'img3d-fal', model: 'mock-img3d', mode: 'mock', usd: 0, ms: 0, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
        return bpyMockOutput(prompt, 'character');
      }
      if (!env.keys.fal) throw new Error('no FAL_KEY in forge.env');
      const cap = spendCap(env);
      if (cap !== null && 'path' in ctx.costs && typeof ctx.costs.path === 'string' && loggedSpend(ctx.costs.path, r => r.generator === 'img3d-fal') >= cap) throw new Error('img3d: spend cap reached');
      return falMeshCharacter(prompt, ctx, env.keys.fal, o);
    }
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
      const cap = spendCap(env);
      if (cap !== null && 'path' in ctx.costs && typeof ctx.costs.path === 'string' && loggedSpend(ctx.costs.path, r => r.generator === 'img3d-fal') >= cap) throw new Error('img3d: spend cap reached');
      const meshKey = falMeshKey(model);
      if (meshKey) return falMeshWeapon(prompt, ctx, meshKey, env.keys.fal, o);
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
}

export async function falMeshCharacter(prompt: string, ctx: GeneratorContext, falKey: string, o: Img3dGeneratorOptions): Promise<GeneratedWeapon> {
  const env = ctx.env;
  if (!ctx.concept) throw new Error('img3d needs a concept image and none is available');
  const ep = FAL_MESH_ENDPOINTS[FAL_MESH_DEFAULTS.character.primary];
  const t0 = Date.now();
  let res: FalMeshResult;
  try {
    const client = (o.falClient ?? falMeshClient)(falKey);
    res = await generateFalMeshWithFallback(
      {
        image: { data: ctx.concept.data, mime: ctx.concept.mime },
        kind: 'character',
        targetTris: Math.min(img3dTargetTris(env), 9000),
        timeoutMs: envInt(env, 'FORGE_IMG3D_TIMEOUT_MS', 300000, 10000, 900000),
        signal: ctx.signal,
        secret: falKey,
        onSubmit: i => ctx.log(`img3d: character submitted to ${i.endpointId} (about $${i.priceUsd.toFixed(2)})`),
        onProgress: p => ctx.stage?.('script', `fal ${p.stage}${p.queuePosition !== undefined ? ` (queue ${p.queuePosition})` : ''}`),
        ...(o.fetch ? { fetch: o.fetch } : {}),
      },
      client,
    );
  } catch (e) {
    const msg = scrubSecrets((e as Error).message ?? String(e), env).slice(0, 300);
    const submitted = e instanceof FalMeshError && e.kind !== 'config' && e.kind !== 'upload' && !!e.requestId;
    ctx.costs.record({ generator: 'img3d-fal', model: ep.id, mode: 'live', usd: submitted ? ep.price(1) : 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: false, note: msg });
    throw new Error(msg, { cause: e });
  }
  ctx.costs.record({ generator: 'img3d-fal', model: res.endpointId, mode: 'live', usd: res.costUsd, ms: res.latencyMs, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
  const name = prompt.replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).slice(0, 3).join(' ') || 'Survivor';
  const post = await postprocessGlb(res.glb, { kind: 'character', name, heightTarget: 1.77 });
  return { glb: post.glb, rawStats: null, tris: post.tris, attach: post.attach, fit: null, mode: 'live', costUsd: res.costUsd, conceptUsed: true, name, height: post.height, sockets: post.sockets };
}

export async function falMeshWeapon(prompt: string, ctx: GeneratorContext, key: FalMeshEndpointKey, falKey: string, o: Img3dGeneratorOptions): Promise<GeneratedWeapon> {
  const env = ctx.env;
  if (!ctx.concept) throw new Error('img3d needs a concept image and none is available');
  const stats = deriveStats(prompt, classifyPrompt(prompt));
  const ep = FAL_MESH_ENDPOINTS[key];
  const t0 = Date.now();
  let res: FalMeshResult;
  try {
    const client = (o.falClient ?? falMeshClient)(falKey);
    res = await generateFalMesh(
      {
        image: { data: ctx.concept.data, mime: ctx.concept.mime },
        kind: 'weapon',
        melee: MELEE_WORDS.test(prompt),
        endpoint: key,
        targetTris: img3dTargetTris(env),
        timeoutMs: envInt(env, 'FORGE_IMG3D_TIMEOUT_MS', 300000, 10000, 900000),
        signal: ctx.signal,
        secret: falKey,
        weaponLength: IMG3D_LENGTHS[stats.weaponClass][0],
        onSubmit: i => ctx.log(`img3d: submitted to ${i.endpointId} (about $${i.priceUsd.toFixed(2)})`),
        onProgress: p => ctx.stage?.('script', `fal ${p.stage}${p.queuePosition !== undefined ? ` (queue ${p.queuePosition})` : ''}`),
        ...(o.fetch ? { fetch: o.fetch } : {}),
      },
      client,
    );
  } catch (e) {
    const msg = scrubSecrets((e as Error).message ?? String(e), env).slice(0, 300);
    const submitted = e instanceof FalMeshError && e.kind !== 'config' && e.kind !== 'upload' && !!e.requestId;
    ctx.costs.record({ generator: 'img3d-fal', model: ep.id, mode: 'live', usd: submitted ? ep.price(1) : 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: false, note: msg });
    throw new Error(msg, { cause: e });
  }
  ctx.costs.record({ generator: 'img3d-fal', model: res.endpointId, mode: 'live', usd: res.costUsd, ms: res.latencyMs, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
  ctx.stage?.('optimize', `fal mesh ${res.rawTris} -> ${res.stats.tris} tris`);
  const post = await postprocessGlb(res.glb, { kind: 'weapon', name: stats.name, weaponClass: stats.weaponClass });
  const ins = await inspectGlb(post.glb);
  const issues = checkAsset(ins, 'weapon', post.attach).filter(i => i.code !== 'tris' || i.fatal);
  const fatal = issues.filter(i => i.fatal);
  if (fatal.length) throw new Error(`img3d: ${fatal.map(i => i.detail).join('; ')}`);
  return {
    glb: post.glb,
    rawStats: stats,
    tris: post.tris,
    attach: post.attach,
    fit: { ok: true, issues: issues.map(i => ({ code: i.code === 'grip' || i.code === 'muzzle' || i.code === 'tris' ? i.code : 'bounds', detail: i.detail })), snapped: 0, tris: post.tris, size: post.size },
    mode: 'live',
    costUsd: res.costUsd,
    conceptUsed: true,
  };
}

export const img3dGenerator: WeaponGenerator = createImg3dGenerator();
