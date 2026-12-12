import { readFileSync } from 'node:fs';
import { type AssetKind, type GeneratorStatus, sanitizeName } from '@oh/shared';
import { classifyPrompt, deriveStats } from '../classify.ts';
import { type ForgeEnv, envInt, envStr } from '../env.ts';
import { DEFAULT_ANTHROPIC_BASE_URL } from '../kit/index.ts';
import { loggedSpend } from '../costlog.ts';
import { resolveBlender, sandboxRefusal } from '../bpy/blender.ts';
import { type LlmClient, anthropicClient } from '../bpy/llm.ts';
import { type PipelineDeps, bpyConfig, runBpyPipeline } from '../bpy/pipeline.ts';
import { type BlenderRunner, blenderRunner } from '../bpy/runner.ts';
import { pickStarter } from '../bpy/starter.ts';
import type { GeneratedWeapon, GeneratorContext, WeaponGenerator } from '../types.ts';

export interface BpyGeneratorOptions {
  llm?: (env: ForgeEnv) => LlmClient | null;
  judge?: (env: ForgeEnv) => LlmClient | null;
  blender?: (env: ForgeEnv) => BlenderRunner | null;
}

function liveClient(env: ForgeEnv): LlmClient | null {
  if (!env.keys.anthropic) return null;
  return anthropicClient({
    apiKey: env.keys.anthropic,
    baseURL: envStr(env, 'FORGE_ANTHROPIC_BASE_URL', DEFAULT_ANTHROPIC_BASE_URL),
    timeoutMs: envInt(env, 'FORGE_BPY_LLM_TIMEOUT_MS', 600_000, 5_000, 1_800_000),
    retries: envInt(env, 'FORGE_BPY_RETRIES', 4, 0, 8),
    backoffMs: envInt(env, 'FORGE_BPY_BACKOFF_MS', 4000, 10, 60_000),
    concurrency: envInt(env, 'FORGE_BPY_LLM_CONC', 4, 1, 32),
  });
}

export function bpyMockOutput(prompt: string, kind: AssetKind): GeneratedWeapon {
  const pick = pickStarter(kind, prompt);
  if (!pick) throw new Error(`bpy mock: the starter library has no ${kind}s`);
  const glb = new Uint8Array(readFileSync(pick.file));
  if (kind === 'character') {
    return {
      glb,
      rawStats: null,
      tris: pick.tris,
      attach: pick.attach ?? { grip: [0, 0, 0], muzzle: [0, 0, 0] },
      fit: null,
      mode: 'mock',
      costUsd: 0,
      conceptUsed: false,
      name: pick.name,
      height: pick.height ?? 1.77,
      sockets: pick.sockets,
    };
  }
  const traits = classifyPrompt(prompt);
  const stats = deriveStats(prompt, traits);
  return { glb, rawStats: stats, tris: pick.tris, attach: pick.attach ?? { grip: [0, 0, 0], muzzle: [0, 0, -0.4] }, fit: null, mode: 'mock', costUsd: 0, conceptUsed: false, name: stats.name };
}

export function spendCap(env: ForgeEnv): number | null {
  const raw = envStr(env, 'FORGE_SPEND_CAP_USD', '');
  const n = Number(raw);
  return raw && Number.isFinite(n) && n > 0 ? n : null;
}

export function createBpyGenerator(o: BpyGeneratorOptions = {}): WeaponGenerator {
  const makeLlm = o.llm ?? liveClient;
  const makeJudge = o.judge ?? liveClient;
  const makeBlender =
    o.blender ??
    ((env: ForgeEnv) => {
      const b = resolveBlender(env);
      return b ? blenderRunner(b.bin, env) : null;
    });
  const hasBlender = (env: ForgeEnv): boolean => (o.blender ? o.blender(env) !== null : resolveBlender(env) !== null);
  return {
    id: 'bpy',
    concept: 'optional',
    kinds: ['weapon', 'character'],
    cacheVariant(env: ForgeEnv, kind: AssetKind): string {
      const c = bpyConfig(env);
      return `${kind}:${c.model}:${c.revisions}:${c.judge ? c.judgeModel : 'nojudge'}`;
    },
    status(env: ForgeEnv, mock: boolean): GeneratorStatus {
      if (mock) return { id: 'bpy', available: true, mode: 'mock', reason: 'starter-library GLB (FORGE_MOCK=1)' };
      if (envStr(env, 'FORGE_BPY', 'auto').toLowerCase() === 'off') return { id: 'bpy', available: false, mode: 'off', reason: 'FORGE_BPY=off' };
      if (!hasBlender(env)) return { id: 'bpy', available: false, mode: 'off', reason: 'Blender not found (set BLENDER_BIN)' };
      const refusal = o.blender ? null : sandboxRefusal(env);
      if (refusal) return { id: 'bpy', available: false, mode: 'off', reason: refusal };
      if (!env.keys.anthropic && !o.llm) return { id: 'bpy', available: false, mode: 'off', reason: 'no ANTHROPIC_API_KEY in forge.env' };
      return { id: 'bpy', available: true, mode: 'live', reason: `Blender + ${bpyConfig(env).model}` };
    },
    async generate(prompt: string, ctx: GeneratorContext): Promise<GeneratedWeapon> {
      const kind: AssetKind = ctx.kind ?? 'weapon';
      const stage = ctx.stage ?? ((_s, m) => ctx.log(m));
      if (ctx.mock) {
        stage('optimize', 'mock: picking a starter-library model');
        const out = bpyMockOutput(prompt, kind);
        ctx.costs.record({ generator: 'bpy', model: 'mock-bpy', mode: 'mock', usd: 0, ms: 0, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
        return out;
      }
      const llm = makeLlm(ctx.env);
      const blender = makeBlender(ctx.env);
      if (!llm) throw new Error('bpy: no ANTHROPIC_API_KEY in forge.env');
      if (!blender) throw new Error('bpy: Blender not found (set BLENDER_BIN)');
      const cap = spendCap(ctx.env);
      if (cap !== null && 'path' in ctx.costs && typeof ctx.costs.path === 'string') {
        const spent = loggedSpend(ctx.costs.path);
        if (spent >= cap) throw new Error(`bpy: spend cap reached ($${spent.toFixed(2)} of $${cap.toFixed(2)})`);
      }
      const cfg = bpyConfig(ctx.env);
      const judge = cfg.judge ? makeJudge(ctx.env) : null;
      const deps: PipelineDeps = { llm, judge, blender };
      const res = await runBpyPipeline(prompt, kind, cfg, deps, { env: ctx.env, signal: ctx.signal, costs: ctx.costs, concept: ctx.concept, log: ctx.log, stage });
      const post = res.best.post;
      stage('optimize', `optimised GLB: ${post.tris} tris, ${(post.glb.length / 1024).toFixed(0)} KB`);
      const name = sanitizeName(res.name, kind === 'character' ? 'Survivor' : 'Forged Weapon');
      return {
        glb: post.glb,
        rawStats: res.stats,
        tris: post.tris,
        attach: post.attach,
        fit: { ok: true, issues: res.best.issues.map(i => ({ code: i.code === 'grip' || i.code === 'muzzle' || i.code === 'bounds' || i.code === 'tris' ? i.code : 'bounds', detail: i.detail })), snapped: 0, tris: post.tris, size: post.size },
        mode: 'live',
        costUsd: res.costUsd,
        conceptUsed: ctx.concept !== null,
        name,
        height: post.height,
        sockets: post.sockets,
      };
    },
  };
}

export const bpyGenerator: WeaponGenerator = createBpyGenerator();
