import { join } from 'node:path';
import {
  type ForgeHealth,
  type GenerateRequest,
  type GenerateResult,
  type GeneratorId,
  DEFAULT_GENERATOR,
  clampWeapon,
  isGeneratorId,
  normalizePrompt,
} from '@oh/shared';
import { ForgeStore, assetId, cacheKey } from './cache.ts';
import { generateConcept, conceptStatus } from './concept/index.ts';
import { JsonlCostLog, costLogPath } from './costlog.ts';
import { type ForgeEnv, envBool, envStr, isMock, scrubSecrets, stripControl } from './env.ts';
import { bpyGenerator } from './generators/bpy.ts';
import { img3dGenerator } from './generators/img3d.ts';
import { primitivesGenerator } from './generators/primitives.ts';
import { kitGenerator } from './kit/index.ts';
import { FORGE_ROOT } from './kit/manifest.ts';
import { planGenerators, runWithFallback } from './select.ts';
import type { CostLog, WeaponGenerator } from './types.ts';

export const MAX_PROMPT = 400;

export function defaultGenerators(): WeaponGenerator[] {
  return [kitGenerator, bpyGenerator, img3dGenerator, primitivesGenerator];
}

export interface ForgeServiceOptions {
  env: ForgeEnv;
  generators?: WeaponGenerator[];
  cacheDir?: string;
  costs?: CostLog;
  log?: (msg: string) => void;
  conceptFetch?: typeof fetch;
}

export class ValidationError extends Error {
  readonly status = 400;
}

export interface ValidRequest {
  prompt: string;
  generator: GeneratorId | undefined;
  concept: boolean | undefined;
  noCache: boolean;
}

export function validateRequest(body: unknown): ValidRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('body must be a JSON object');
  const b = body as Record<string, unknown>;
  if (typeof b.prompt !== 'string') throw new ValidationError('prompt must be a string');
  const prompt = stripControl(b.prompt).trim();
  if (prompt.length < 1) throw new ValidationError('prompt is empty');
  if ([...prompt].length > MAX_PROMPT) throw new ValidationError(`prompt is longer than ${MAX_PROMPT} characters`);
  if (b.generator !== undefined && !isGeneratorId(b.generator)) throw new ValidationError('unknown generator');
  if (b.concept !== undefined && typeof b.concept !== 'boolean') throw new ValidationError('concept must be a boolean');
  if (b.noCache !== undefined && typeof b.noCache !== 'boolean') throw new ValidationError('noCache must be a boolean');
  return { prompt, generator: b.generator as GeneratorId | undefined, concept: b.concept as boolean | undefined, noCache: b.noCache === true };
}

export class ForgeService {
  readonly env: ForgeEnv;
  readonly mock: boolean;
  readonly generators: Map<GeneratorId, WeaponGenerator>;
  readonly store: ForgeStore;
  readonly costs: CostLog;
  readonly log: (msg: string) => void;
  private readonly inflight = new Map<string, Promise<GenerateResult>>();
  private readonly shutdown = new AbortController();
  private readonly conceptFetch: typeof fetch | undefined;

  constructor(o: ForgeServiceOptions) {
    this.env = o.env;
    this.mock = isMock(o.env);
    this.generators = new Map((o.generators ?? defaultGenerators()).map(g => [g.id, g]));
    this.store = new ForgeStore(o.cacheDir ?? envStr(o.env, 'FORGE_CACHE_DIR', join(FORGE_ROOT, '.forge-cache')));
    this.costs = o.costs ?? new JsonlCostLog(costLogPath(o.env));
    this.log = o.log ?? (() => undefined);
    this.conceptFetch = o.conceptFetch;
  }

  defaultGenerator(): GeneratorId {
    const v = envStr(this.env, 'FORGE_GENERATOR', DEFAULT_GENERATOR);
    return isGeneratorId(v) ? v : DEFAULT_GENERATOR;
  }

  health(): ForgeHealth {
    return {
      ok: true,
      mock: this.mock,
      defaultGenerator: this.defaultGenerator(),
      generators: [...this.generators.values()].map(g => g.status(this.env, this.mock)),
    };
  }

  summary(): string {
    const parts = [`mock=${this.mock ? 1 : 0}`];
    for (const g of this.generators.values()) parts.push(`${g.id}=${g.status(this.env, this.mock).mode}`);
    const c = conceptStatus(this.env, this.mock);
    parts.push(`concept=${c.available ? c.provider : 'off'}`);
    return parts.join(', ');
  }

  close(): void {
    this.shutdown.abort(new Error('forge shutting down'));
  }

  async generate(req: GenerateRequest, onStatus?: (msg: string) => void): Promise<GenerateResult> {
    const v = validateRequest(req);
    const t0 = Date.now();
    const requested = v.generator ?? this.defaultGenerator();
    const { order, skipped } = planGenerators(requested, this.generators, this.env, this.mock);
    const first = order.find(p => p.status.available);
    if (!first) throw new Error('no generator available');
    const conceptAvail = conceptStatus(this.env, this.mock).available;
    const wantConcept = (v.concept ?? envBool(this.env, 'FORGE_CONCEPT_DEFAULT', true)) && conceptAvail;
    const expectConcept = first.gen.concept === 'required' || (first.gen.concept === 'optional' && wantConcept);
    const mode = first.status.mode === 'live' ? 'live' : 'mock';
    const key = cacheKey(v.prompt, first.gen.id, mode, expectConcept);
    if (!v.noCache) {
      const hit = this.store.get(key);
      if (hit) {
        this.costs.record({ generator: hit.generator, model: 'cache', mode: hit.mode, usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: true, ok: true });
        onStatus?.('cache hit');
        return { ...hit, prompt: v.prompt, requestedGenerator: requested, fallbackFrom: skipped.filter(id => order.findIndex(p => p.gen.id === id) < order.indexOf(first)), cached: true, ms: Date.now() - t0 };
      }
      const running = this.inflight.get(key);
      if (running) {
        onStatus?.('joining an identical request in progress');
        const r = await running;
        return { ...r, prompt: v.prompt, requestedGenerator: requested, ms: Date.now() - t0 };
      }
    }
    const job = this.run(v, requested, wantConcept, key, first.gen.id, mode, t0, onStatus);
    if (!v.noCache) {
      this.inflight.set(key, job);
      job.then(
        () => this.inflight.delete(key),
        () => this.inflight.delete(key),
      );
    }
    return job;
  }

  private async run(v: ValidRequest, requested: GeneratorId, wantConcept: boolean, key: string, firstId: GeneratorId, firstMode: 'live' | 'mock', t0: number, onStatus?: (msg: string) => void): Promise<GenerateResult> {
    const signal = this.shutdown.signal;
    const log = (m: string): void => this.log(scrubSecrets(`[${normalizePrompt(v.prompt).slice(0, 40)}] ${m}`, this.env));
    const status = (m: string): void => {
      log(m);
      onStatus?.(m);
    };
    const out = await runWithFallback(v.prompt, {
      requested,
      generators: this.generators,
      ctx: { mock: this.mock, env: this.env, log: status, signal, costs: this.costs },
      wantConcept,
      getConcept: () => generateConcept(v.prompt, { env: this.env, mock: this.mock, signal, costs: this.costs, log: status, ...(this.conceptFetch ? { fetch: this.conceptFetch } : {}) }),
      status,
    });
    const stats = clampWeapon(out.weapon.rawStats);
    const statsJson = JSON.stringify(stats, null, 2);
    const id = assetId(out.weapon.glb, statsJson);
    this.store.writeAsset(id, out.weapon.glb, statsJson);
    const conceptCost = out.concept ? out.concept.costUsd : 0;
    const result: GenerateResult = {
      id,
      prompt: v.prompt,
      generator: out.generator,
      requestedGenerator: requested,
      fallbackFrom: out.fallbackFrom,
      mode: out.weapon.mode,
      cached: false,
      stats,
      glbUrl: `/api/forge/assets/${id}.glb`,
      statsUrl: `/api/forge/assets/${id}.json`,
      tris: out.weapon.tris,
      attach: out.weapon.attach,
      fit: out.weapon.fit,
      conceptUsed: out.weapon.conceptUsed,
      costUsd: Math.round((out.weapon.costUsd + conceptCost) * 1e6) / 1e6,
      ms: Date.now() - t0,
    };
    if (out.generator === firstId && out.weapon.mode === firstMode) this.store.put(key, result);
    status(`done: ${out.generator} (${out.weapon.mode}), ${out.weapon.tris} tris`);
    return result;
  }
}
