import { join } from 'node:path';
import {
  type AssetKind,
  CHARACTER_HITBOX,
  type CharacterRequest,
  type CharacterResult,
  type ForgeHealth,
  type ForgeStage,
  type ForgeStatusEvent,
  type GenerateRequest,
  type GenerateResult,
  type GeneratorId,
  DEFAULT_GENERATOR,
  RECEIPT_TTL_MS,
  clampWeapon,
  forgeAssetUrl,
  signReceipt,
  isGeneratorId,
  normalizePrompt,
  sanitizeName,
} from '@oh/shared';
import { ForgeStore, assetId, cacheKey } from './cache.ts';
import { generateConcept, conceptStatus } from './concept/index.ts';
import { JsonlCostLog, costLogPath } from './costlog.ts';
import { type ForgeEnv, envBool, envInt, envStr, isMock, scrubSecrets, stripControl } from './env.ts';
import { resolveBlender } from './bpy/blender.ts';
import { bpyGenerator } from './generators/bpy.ts';
import { img3dGenerator } from './generators/img3d.ts';
import { primitivesGenerator } from './generators/primitives.ts';
import { kitGenerator } from './kit/index.ts';
import { FORGE_ROOT } from './kit/manifest.ts';
import { planGenerators, runWithFallback, supportsKind } from './select.ts';
import type { ConceptImage, CostLog, GeneratedWeapon, WeaponGenerator } from './types.ts';

export const MAX_PROMPT = 400;

export function defaultGenerators(): WeaponGenerator[] {
  return [bpyGenerator, kitGenerator, img3dGenerator, primitivesGenerator];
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
  owner: string | undefined;
}

const CONCEPT_PREVIEW_MAX_BYTES = 1_500_000;

export type StatusCallback = (message: string, ev: ForgeStatusEvent) => void;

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
  if (b.owner !== undefined && (typeof b.owner !== 'string' || !/^[0-9a-fA-F]{64}$/.test(b.owner))) throw new ValidationError('owner must be a 64 character hex identity');
  return { prompt, generator: b.generator as GeneratorId | undefined, concept: b.concept as boolean | undefined, noCache: b.noCache === true, owner: typeof b.owner === 'string' ? b.owner.toLowerCase() : undefined };
}

interface Outcome {
  weapon: GeneratedWeapon;
  generator: GeneratorId;
  fallbackFrom: GeneratorId[];
  conceptCost: number;
}

export class ForgeService {
  readonly env: ForgeEnv;
  readonly mock: boolean;
  readonly generators: Map<GeneratorId, WeaponGenerator>;
  readonly store: ForgeStore;
  readonly costs: CostLog;
  readonly log: (msg: string) => void;
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly shutdown = new AbortController();
  private readonly conceptFetch: typeof fetch | undefined;

  constructor(o: ForgeServiceOptions) {
    this.env = o.env;
    this.mock = isMock(o.env);
    this.generators = new Map((o.generators ?? defaultGenerators()).map(g => [g.id, g]));
    this.store = new ForgeStore(o.cacheDir ?? envStr(o.env, 'FORGE_CACHE_DIR', join(FORGE_ROOT, '.forge-cache')), envInt(o.env, 'FORGE_ASSET_QUOTA_MB', 1024, 16, 1024 * 1024) * 1024 * 1024);
    this.costs = o.costs ?? new JsonlCostLog(costLogPath(o.env));
    this.log = o.log ?? (() => undefined);
    this.conceptFetch = o.conceptFetch;
  }

  defaultGenerator(kind: AssetKind = 'weapon'): GeneratorId {
    const v = envStr(this.env, kind === 'character' ? 'FORGE_CHARACTER_GENERATOR' : 'FORGE_GENERATOR', '');
    if (isGeneratorId(v)) {
      const g = this.generators.get(v);
      if (g && supportsKind(g, kind)) return v;
    }
    const bpy = this.generators.get('bpy');
    if (kind === 'character') return bpy && bpy.status(this.env, this.mock, kind).available ? 'bpy' : 'primitives';
    if (bpy && resolveBlender(this.env) && bpy.status(this.env, this.mock, kind).available) return 'bpy';
    return this.generators.has(DEFAULT_GENERATOR) ? DEFAULT_GENERATOR : 'primitives';
  }

  health(): ForgeHealth & { defaultCharacterGenerator: GeneratorId } {
    return {
      ok: true,
      mock: this.mock,
      defaultGenerator: this.defaultGenerator('weapon'),
      defaultCharacterGenerator: this.defaultGenerator('character'),
      generators: [...this.generators.values()].map(g => g.status(this.env, this.mock)),
    };
  }

  summary(): string {
    const parts = [`mock=${this.mock ? 1 : 0}`, `default=${this.defaultGenerator('weapon')}`];
    for (const g of this.generators.values()) parts.push(`${g.id}=${g.status(this.env, this.mock).mode}`);
    const c = conceptStatus(this.env, this.mock);
    parts.push(`concept=${c.available ? c.provider : 'off'}`);
    return parts.join(', ');
  }

  close(): void {
    this.shutdown.abort(new Error('forge shutting down'));
  }

  private plan(kind: AssetKind, requested: GeneratorId, wantConceptReq: boolean | undefined) {
    const { order, skipped } = planGenerators(requested, this.generators, this.env, this.mock, kind);
    const first = order.find(p => p.status.available);
    if (!first) throw new Error('no generator available');
    const conceptAvail = kind === 'weapon' && conceptStatus(this.env, this.mock).available;
    const wantConcept = (wantConceptReq ?? envBool(this.env, 'FORGE_CONCEPT_DEFAULT', true)) && conceptAvail;
    const expectConcept = first.gen.concept === 'required' || (first.gen.concept === 'optional' && wantConcept);
    const mode: 'live' | 'mock' = first.status.mode === 'live' ? 'live' : 'mock';
    const variant = `${kind}:${first.gen.cacheVariant?.(this.env, kind) ?? ''}`;
    const before = order.indexOf(first);
    const skippedBefore = skipped.filter(id => {
      const i = order.findIndex(p => p.gen.id === id);
      return i >= 0 && i < before;
    });
    return { first, wantConcept, expectConcept, mode, variant, skippedBefore };
  }

  private emitter(prompt: string, onStatus?: StatusCallback) {
    const log = (m: string): void => this.log(scrubSecrets(`[${normalizePrompt(prompt).slice(0, 40)}] ${m}`, this.env));
    const stage = (st: ForgeStage, message: string, round?: number): void => {
      log(message);
      const ev: ForgeStatusEvent = { type: 'status', message: message.slice(0, 300), stage: st };
      if (round !== undefined) ev.round = round;
      onStatus?.(ev.message, ev);
    };
    const concept = (img: ConceptImage): void => {
      if (img.data.length > CONCEPT_PREVIEW_MAX_BYTES) return;
      const ev: ForgeStatusEvent = { type: 'status', message: `concept painted (${img.provider})`, stage: 'concept', image: `data:${img.mime};base64,${Buffer.from(img.data).toString('base64')}` };
      onStatus?.(ev.message, ev);
    };
    return { log, stage, concept };
  }

  private async produce(kind: AssetKind, prompt: string, requested: GeneratorId, wantConcept: boolean, onStatus?: StatusCallback, cancel?: AbortSignal): Promise<Outcome> {
    const signal = cancel ? AbortSignal.any([this.shutdown.signal, cancel]) : this.shutdown.signal;
    const { log, stage, concept } = this.emitter(prompt, onStatus);
    const out = await runWithFallback(prompt, {
      onConcept: concept,
      requested,
      generators: this.generators,
      ctx: { mock: this.mock, env: this.env, log, signal, costs: this.costs, kind, stage },
      wantConcept,
      getConcept: () => generateConcept(prompt, { env: this.env, mock: this.mock, signal, costs: this.costs, log, ...(this.conceptFetch ? { fetch: this.conceptFetch } : {}) }),
    });
    return { weapon: out.weapon, generator: out.generator, fallbackFrom: out.fallbackFrom, conceptCost: out.concept ? out.concept.costUsd : 0 };
  }

  private dedupe<R>(key: string, noCache: boolean, job: () => Promise<R>): Promise<R> {
    if (noCache) return job();
    const running = this.inflight.get(key) as Promise<R> | undefined;
    if (running) return running;
    const p = job();
    this.inflight.set(key, p);
    p.then(
      () => this.inflight.delete(key),
      () => this.inflight.delete(key),
    );
    return p;
  }

  async generate(req: GenerateRequest, onStatus?: StatusCallback, cancel?: AbortSignal): Promise<GenerateResult> {
    const v = validateRequest(req);
    const t0 = Date.now();
    const requested = v.generator ?? this.defaultGenerator('weapon');
    const plan = this.plan('weapon', requested, v.concept);
    const key = cacheKey(v.prompt, plan.first.gen.id, plan.mode, plan.expectConcept, plan.variant);
    const { stage } = this.emitter(v.prompt, onStatus);
    if (!v.noCache) {
      const hit = this.store.get<GenerateResult>(key);
      if (hit) {
        this.costs.record({ generator: hit.generator, model: 'cache', mode: hit.mode, usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: true, ok: true });
        stage('cache', 'cache hit');
        return this.signWeapon({ ...hit, prompt: v.prompt, requestedGenerator: requested, fallbackFrom: plan.skippedBefore, cached: true, ms: Date.now() - t0 }, v.owner);
      }
      if (this.inflight.has(key)) stage('cache', 'joining an identical request in progress');
    }
    const r = await this.dedupe(key, v.noCache, async () => {
      const out = await this.produce('weapon', v.prompt, requested, plan.wantConcept, onStatus, v.noCache ? cancel : undefined);
      const stats = clampWeapon(out.weapon.rawStats);
      const statsJson = JSON.stringify(stats, null, 2);
      const id = assetId(out.weapon.glb, statsJson);
      this.store.writeAsset(id, out.weapon.glb, statsJson);
      const result: GenerateResult = {
        id,
        prompt: v.prompt,
        generator: out.generator,
        requestedGenerator: requested,
        fallbackFrom: out.fallbackFrom,
        mode: out.weapon.mode,
        cached: false,
        stats,
        glbUrl: forgeAssetUrl(id),
        statsUrl: `/api/forge/assets/${id}.json`,
        tris: out.weapon.tris,
        attach: out.weapon.attach,
        fit: out.weapon.fit,
        conceptUsed: out.weapon.conceptUsed,
        costUsd: Math.round((out.weapon.costUsd + out.conceptCost) * 1e6) / 1e6,
        ms: Date.now() - t0,
      };
      if (out.generator === plan.first.gen.id && out.weapon.mode === plan.mode) this.store.put(key, result);
      stage('done', `done: ${out.generator} (${out.weapon.mode}), ${out.weapon.tris} tris`);
      return result;
    });
    return this.signWeapon({ ...r, prompt: v.prompt, requestedGenerator: requested, ms: Date.now() - t0 }, v.owner);
  }

  private receiptKey(): string {
    return envStr(this.env, 'FORGE_RECEIPT_KEY', '');
  }

  private signWeapon(r: GenerateResult, owner: string | undefined): GenerateResult {
    const key = this.receiptKey();
    const { receipt: _old, ...rest } = r;
    if (!key || !owner) return rest;
    return { ...rest, receipt: signReceipt(key, { kind: 'weapon', owner, glbUrl: r.glbUrl, generator: r.generator, payload: JSON.stringify(r.stats) }, Date.now() + RECEIPT_TTL_MS) };
  }

  private signCharacter(r: CharacterResult, owner: string | undefined): CharacterResult {
    const key = this.receiptKey();
    const { receipt: _old, ...rest } = r;
    if (!key || !owner) return rest;
    return { ...rest, receipt: signReceipt(key, { kind: 'character', owner, glbUrl: r.glbUrl, generator: r.generator, payload: r.name }, Date.now() + RECEIPT_TTL_MS) };
  }

  async generateCharacter(req: CharacterRequest, onStatus?: StatusCallback, cancel?: AbortSignal): Promise<CharacterResult> {
    const v = validateRequest(req);
    const t0 = Date.now();
    const requested = v.generator ?? this.defaultGenerator('character');
    const g = this.generators.get(requested);
    if (!g || !supportsKind(g, 'character')) throw new ValidationError(`generator ${requested} cannot make characters`);
    const plan = this.plan('character', requested, false);
    const key = cacheKey(v.prompt, plan.first.gen.id, plan.mode, false, plan.variant);
    const { stage } = this.emitter(v.prompt, onStatus);
    if (!v.noCache) {
      const hit = this.store.get<CharacterResult>(key);
      if (hit) {
        this.costs.record({ generator: hit.generator, model: 'cache', mode: hit.mode, usd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, cached: true, ok: true });
        stage('cache', 'cache hit');
        return this.signCharacter({ ...hit, prompt: v.prompt, requestedGenerator: requested, cached: true, ms: Date.now() - t0 }, v.owner);
      }
    }
    const r = await this.dedupe(key, v.noCache, async () => {
      const out = await this.produce('character', v.prompt, requested, false, onStatus, v.noCache ? cancel : undefined);
      const w = out.weapon;
      const name = sanitizeName(w.name, 'Survivor');
      const sockets = w.sockets ?? {};
      const meta = { kind: 'character', name, height: w.height ?? CHARACTER_HITBOX.height, hitbox: CHARACTER_HITBOX, sockets, tris: w.tris };
      const metaJson = JSON.stringify(meta, null, 2);
      const id = assetId(w.glb, metaJson);
      this.store.writeAsset(id, w.glb, metaJson);
      const result: CharacterResult = {
        kind: 'character',
        id,
        prompt: v.prompt,
        name,
        generator: out.generator,
        requestedGenerator: requested,
        fallbackFrom: [...plan.skippedBefore, ...out.fallbackFrom.filter(x => !plan.skippedBefore.includes(x))],
        mode: w.mode,
        cached: false,
        glbUrl: forgeAssetUrl(id),
        metaUrl: `/api/forge/assets/${id}.json`,
        tris: w.tris,
        height: meta.height,
        hitbox: CHARACTER_HITBOX,
        sockets,
        costUsd: Math.round(w.costUsd * 1e6) / 1e6,
        ms: Date.now() - t0,
      };
      if (out.generator === plan.first.gen.id && w.mode === plan.mode) this.store.put(key, result);
      stage('done', `done: ${out.generator} (${w.mode}), ${w.tris} tris`);
      return result;
    });
    return this.signCharacter({ ...r, prompt: v.prompt, requestedGenerator: requested, ms: Date.now() - t0 }, v.owner);
  }
}
