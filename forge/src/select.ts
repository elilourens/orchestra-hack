import { type AssetKind, type ForgeStage, type GeneratorId, type GeneratorStatus, isGeneratorId } from '@oh/shared';
import { resolveBlender } from './bpy/blender.ts';
import { type ForgeEnv, envStr } from './env.ts';
import type { ConceptImage, GeneratedWeapon, GeneratorContext, WeaponGenerator } from './types.ts';

export const DEFAULT_FALLBACK_CHAIN: GeneratorId[] = ['bpy', 'kit', 'primitives'];

export function supportsKind(gen: WeaponGenerator, kind: AssetKind): boolean {
  return (gen.kinds ?? ['weapon']).includes(kind);
}

export function fallbackChain(env: ForgeEnv): GeneratorId[] {
  const def = resolveBlender(env) ? DEFAULT_FALLBACK_CHAIN : DEFAULT_FALLBACK_CHAIN.filter(id => id !== 'bpy');
  const raw = envStr(env, 'FORGE_FALLBACK_CHAIN', def.join(','));
  const ids = raw
    .split(',')
    .map(s => s.trim())
    .filter(isGeneratorId);
  if (!ids.includes('primitives')) ids.push('primitives');
  return [...new Set(ids)];
}

export function generatorOrder(requested: GeneratorId, chain: readonly GeneratorId[]): GeneratorId[] {
  const out: GeneratorId[] = [requested];
  for (const id of chain) if (!out.includes(id)) out.push(id);
  if (!out.includes('primitives')) out.push('primitives');
  return out;
}

export interface PlannedGenerator {
  gen: WeaponGenerator;
  status: GeneratorStatus;
}

export function planGenerators(requested: GeneratorId, generators: ReadonlyMap<GeneratorId, WeaponGenerator>, env: ForgeEnv, mock: boolean, kind: AssetKind = 'weapon'): { order: PlannedGenerator[]; skipped: GeneratorId[] } {
  const order: PlannedGenerator[] = [];
  const skipped: GeneratorId[] = [];
  for (const id of generatorOrder(requested, fallbackChain(env))) {
    const gen = generators.get(id);
    if (!gen || !supportsKind(gen, kind)) {
      skipped.push(id);
      continue;
    }
    const status = gen.status(env, mock, kind);
    if (!status.available) skipped.push(id);
    order.push({ gen, status });
  }
  return { order, skipped };
}

export interface FallbackOutcome {
  weapon: GeneratedWeapon;
  generator: GeneratorId;
  fallbackFrom: GeneratorId[];
  concept: ConceptImage | null;
}

export interface RunOptions {
  requested: GeneratorId;
  generators: ReadonlyMap<GeneratorId, WeaponGenerator>;
  ctx: Omit<GeneratorContext, 'concept'>;
  wantConcept: boolean;
  getConcept: () => Promise<ConceptImage | null>;
  onConcept?: (concept: ConceptImage) => void;
  status?: (msg: string) => void;
}

export async function runWithFallback(prompt: string, o: RunOptions): Promise<FallbackOutcome> {
  const kind = o.ctx.kind ?? 'weapon';
  const say = (stage: ForgeStage, msg: string): void => {
    if (o.ctx.stage) o.ctx.stage(stage, msg);
    else o.status?.(msg);
  };
  const { order } = planGenerators(o.requested, o.generators, o.ctx.env, o.ctx.mock, kind);
  const fallbackFrom: GeneratorId[] = [];
  let concept: ConceptImage | null = null;
  let conceptTried = false;
  let lastError = 'no generator available';
  for (const { gen, status } of order) {
    if (!status.available) {
      fallbackFrom.push(gen.id);
      say('fallback', `${gen.id} unavailable (${status.reason})`);
      continue;
    }
    const needs = gen.concept === 'required' || (gen.concept === 'optional' && o.wantConcept);
    if (needs && !conceptTried) {
      conceptTried = true;
      say('concept', 'painting a concept image');
      concept = await o.getConcept();
      if (concept) o.onConcept?.(concept);
    }
    if (gen.concept === 'required' && !concept) {
      fallbackFrom.push(gen.id);
      say('fallback', `${gen.id} skipped: no concept image`);
      continue;
    }
    try {
      say('script', `generating with ${gen.id} (${status.mode})`);
      const weapon = await gen.generate(prompt, { ...o.ctx, concept: needs ? concept : null });
      return { weapon, generator: gen.id, fallbackFrom, concept: needs ? concept : null };
    } catch (e) {
      if (o.ctx.signal.aborted) throw e;
      lastError = (e as Error).message ?? String(e);
      fallbackFrom.push(gen.id);
      o.ctx.log(`${gen.id} failed: ${lastError}`);
      say('fallback', `${gen.id} failed, falling back`);
    }
  }
  throw new Error(`all generators failed: ${lastError}`);
}
