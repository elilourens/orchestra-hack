import { CLASS_SPECS, type GeneratorStatus, type WeaponClass, WEAPON_CLASSES } from '@oh/shared';
import { type ForgeEnv, envInt, envStr, scrubSecrets } from '../env.ts';
import { classifyPrompt, deriveStats, nameFromPrompt, type PromptTraits } from '../classify.ts';
import { writeWeaponGlb } from '../geometry/glb.ts';
import type { GeneratedWeapon, GeneratorContext, WeaponGenerator } from '../types.ts';
import { type KitCallOptions, KitCallError, buildKitRequest, callKitModel } from './anthropic.ts';
import { buildKit } from './build.ts';
import { runFit } from './fit.ts';
import { DEFAULT_MANIFEST, buildCatalogue, loadKitIndex } from './manifest.ts';
import { resolveKit, type ResolvedKit } from './resolve.ts';
import { mockAssembly } from './templates.ts';

export const DEFAULT_KIT_MODEL = 'claude-opus-5-5';
export const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com';

export type KitLiveSetting = 'auto' | 'on' | 'off';

export function kitLiveSetting(env: ForgeEnv): KitLiveSetting {
  const v = envStr(env, 'FORGE_KIT_LIVE', 'auto').toLowerCase();
  if (v === '0' || v === 'false' || v === 'off' || v === 'no') return 'off';
  if (v === '1' || v === 'true' || v === 'on' || v === 'yes') return 'on';
  return 'auto';
}

export function kitLiveEnabled(env: ForgeEnv): boolean {
  return kitLiveSetting(env) !== 'off' && env.keys.anthropic !== null;
}

export function kitDir(env: ForgeEnv): string | null {
  const d = envStr(env, 'KIT_DIR', envStr(env, 'FORGE_KIT_DIR', ''));
  return d || null;
}

function effortOf(env: ForgeEnv): KitCallOptions['effort'] {
  const v = envStr(env, 'FORGE_KIT_EFFORT', 'medium').toLowerCase();
  return v === 'low' || v === 'medium' || v === 'high' || v === 'xhigh' || v === 'max' ? v : null;
}

let catalogueCache: { path: string; text: string } | null = null;

function catalogueFor(path: string): string {
  if (catalogueCache?.path !== path) catalogueCache = { path, text: buildCatalogue(loadKitIndex(path).manifest) };
  return catalogueCache.text;
}

function isClass(v: unknown): v is WeaponClass {
  return typeof v === 'string' && (WEAPON_CLASSES as readonly string[]).includes(v);
}

export function traitsFromAssembly(base: PromptTraits, stats: unknown): PromptTraits {
  const s = stats && typeof stats === 'object' ? (stats as Record<string, unknown>) : {};
  const cls = isClass(s.weaponClass) ? s.weaponClass : isClass(s.class) ? s.class : base.weaponClass;
  const spec = CLASS_SPECS[cls];
  const fm = s.fireMode === 'projectile' || s.fireMode === 'hitscan' ? s.fireMode : base.fireMode;
  const fireMode = spec.modes.includes(fm) ? fm : (spec.modes[0] ?? 'hitscan');
  const auto = typeof s.auto === 'boolean' ? s.auto : cls === base.weaponClass ? base.auto : spec.defaults.auto;
  return { ...base, weaponClass: cls, fireMode, auto };
}

export interface KitBuildResult {
  weapon: Omit<GeneratedWeapon, 'mode' | 'costUsd' | 'conceptUsed'>;
  resolved: ResolvedKit;
  realParts: number;
  proxyParts: number;
}

export async function assembleKitWeapon(prompt: string, assembly: unknown, env: ForgeEnv, manifestPath = DEFAULT_MANIFEST): Promise<KitBuildResult> {
  const { manifest } = loadKitIndex(manifestPath);
  const resolved = resolveKit(assembly, manifest);
  if (!resolved.placements.length) throw new Error(`no kit parts resolved (${resolved.warnings.slice(0, 3).join('; ')})`);
  const traits = traitsFromAssembly(classifyPrompt(prompt), resolved.stats);
  const stats = deriveStats(prompt, traits, resolved.stats, resolved.name);
  const built = await buildKit(resolved, kitDir(env));
  const fit = await runFit(built.parts, { weaponClass: stats.weaponClass, snap: true, gripHint: built.gripHint, orphans: resolved.orphans });
  const glb = await writeWeaponGlb(fit.groups, { name: stats.name, grip: fit.attach.grip, muzzle: fit.attach.muzzle });
  return {
    weapon: { glb, rawStats: stats, tris: fit.report.tris, attach: fit.attach, fit: fit.report },
    resolved,
    realParts: built.realParts,
    proxyParts: built.proxyParts,
  };
}

function tokensIn(u: { inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }): number {
  return u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
}

export const kitGenerator: WeaponGenerator = {
  id: 'kit',
  concept: 'optional',
  status(env: ForgeEnv, _mock: boolean): GeneratorStatus {
    const setting = kitLiveSetting(env);
    const parts = kitDir(env) ? 'parts from KIT_DIR' : 'proxy parts';
    if (setting === 'off') return { id: 'kit', available: true, mode: 'mock', reason: `FORGE_KIT_LIVE=0: template assemblies, ${parts}` };
    if (!env.keys.anthropic) return { id: 'kit', available: true, mode: 'mock', reason: `no ANTHROPIC_API_KEY in forge.env: template assemblies, ${parts}` };
    return { id: 'kit', available: true, mode: 'live', reason: `${envStr(env, 'FORGE_KIT_MODEL', DEFAULT_KIT_MODEL)} assembles, ${parts}` };
  },
  async generate(prompt: string, ctx: GeneratorContext): Promise<GeneratedWeapon> {
    const env = ctx.env;
    const manifestPath = envStr(env, 'FORGE_KIT_MANIFEST', DEFAULT_MANIFEST);
    const catalogue = catalogueFor(manifestPath);
    const model = envStr(env, 'FORGE_KIT_MODEL', DEFAULT_KIT_MODEL);
    const effort = effortOf(env);
    const maxTokens = envInt(env, 'FORGE_KIT_MAX_TOKENS', 32000, 1024, 128000);
    if (kitLiveEnabled(env)) {
      const concept = ctx.concept && ctx.concept.provider !== 'mock' ? ctx.concept : null;
      if (ctx.concept && !concept) ctx.log('kit: mock concept image not sent to the live model');
      const params = buildKitRequest(model, effort, maxTokens, catalogue, prompt, concept);
      ctx.log(`kit: asking ${model}${effort ? ` (effort ${effort})` : ''}${concept ? ' with the concept image' : ''}`);
      try {
        const res = await callKitModel(
          {
            apiKey: env.keys.anthropic!,
            baseURL: envStr(env, 'FORGE_ANTHROPIC_BASE_URL', DEFAULT_ANTHROPIC_BASE_URL),
            model,
            effort,
            maxTokens,
            timeoutMs: envInt(env, 'FORGE_TIMEOUT_MS', 90000, 1000, 900000),
            signal: ctx.signal,
          },
          params,
        );
        ctx.costs.record({ generator: 'kit', model: res.model, mode: 'live', usd: res.costUsd, ms: res.ms, tokensIn: tokensIn(res.usage), tokensOut: res.usage.outputTokens, cached: res.usage.cacheReadTokens > 0, ok: true });
        ctx.log(`kit: ${res.model} replied in ${res.ms} ms ($${res.costUsd.toFixed(4)})`);
        const built = await assembleKitWeapon(prompt, res.assembly, env, manifestPath);
        if (built.resolved.warnings.length) ctx.log(`kit: ${built.resolved.warnings.length} assembly warnings: ${built.resolved.warnings.slice(0, 4).join('; ')}`);
        return { ...built.weapon, mode: 'live', costUsd: res.costUsd, conceptUsed: concept !== null };
      } catch (e) {
        if (ctx.signal.aborted && !(e instanceof KitCallError)) throw e;
        const msg = scrubSecrets(e instanceof Error ? e.message : String(e), env).slice(0, 300);
        const ke = e instanceof KitCallError ? e : null;
        ctx.costs.record({ generator: 'kit', model, mode: 'live', usd: ke?.costUsd ?? 0, ms: ke?.ms ?? 0, tokensIn: ke ? tokensIn(ke.usage) : 0, tokensOut: ke?.usage.outputTokens ?? 0, cached: false, ok: false, note: msg });
        ctx.log(`kit: live assembly failed (${msg}); using the template assembly`);
      }
    }
    const t0 = Date.now();
    const traits = classifyPrompt(prompt);
    const params = buildKitRequest(model, effort, maxTokens, catalogue, prompt, ctx.concept);
    const conceptUsed = params.messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'image'));
    const assembly = mockAssembly(traits, nameFromPrompt(prompt, traits));
    const built = await assembleKitWeapon(prompt, assembly, env, manifestPath);
    ctx.costs.record({ generator: 'kit', model: 'kit-template', mode: 'mock', usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: false, ok: true });
    return { ...built.weapon, mode: 'mock', costUsd: 0, conceptUsed };
  },
};
