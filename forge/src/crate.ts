import { createHash, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type CrateDelivery,
  type CrateEvent,
  type CrateRequest,
  type CrateSource,
  type CrateStage,
  type GenerateResult,
  type GeneratorId,
  RECEIPT_TTL_MS,
  clampWeapon,
  cratePayload,
  cratePrompt,
  crateStageFromMessage,
  crateStageIndex,
  isCratePrompt,
  isGeneratorId,
  signReceipt,
} from '@oh/shared';
import { loadStarter, pickStarter } from './bpy/starter.ts';
import { ASSET_ID_RE } from './cache.ts';
import { envInt, envStr, scrubSecrets } from './env.ts';
import { type ForgeService, ValidationError } from './service.ts';

export const CRATE_CONCEPT_RE = /^([a-f0-9]{24})\.(png|jpg|webp)$/;

export function validateCrateRequest(body: unknown): CrateRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('body must be a JSON object');
  const b = body as Record<string, unknown>;
  if (typeof b.useId !== 'string' || !/^\d{1,20}$/.test(b.useId)) throw new ValidationError('useId must be a decimal string');
  if (typeof b.seed !== 'number' || !Number.isInteger(b.seed) || b.seed < 0 || b.seed > 0xffffffff) throw new ValidationError('seed must be a u32');
  if (typeof b.owner !== 'string' || !/^[0-9a-fA-F]{64}$/.test(b.owner)) throw new ValidationError('owner must be a 64 character hex identity');
  return { useId: b.useId, seed: b.seed, owner: b.owner.toLowerCase() };
}

interface PoolEntry {
  seed: number;
  prompt: string;
  result: Omit<GenerateResult, 'receipt'>;
  conceptUrl: string;
}

interface Picked {
  prompt: string;
  stats: CrateDelivery['stats'];
  glbUrl: string;
  generator: GeneratorId;
  source: CrateSource;
  conceptUrl: string;
  costUsd: number;
}

export interface CrateForgeOptions {
  log?: (msg: string) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  stepMs?: number;
}

const MIME_EXT: Record<string, 'png' | 'jpg' | 'webp'> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp' };

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class CrateForge {
  readonly service: ForgeService;
  readonly poolSize: number;
  readonly capUsd: number;
  readonly estUsd: number;
  readonly etaMs: number;
  readonly dir: string;
  readonly conceptDir: string;
  private readonly poolFile: string;
  private pool: PoolEntry[] = [];
  private readonly nextSeeds: number[] = [];
  private spent = 0;
  private filling: Promise<void> | null = null;
  private readonly done = new Map<string, { at: number; p: Promise<CrateDelivery> }>();
  private readonly stop = new AbortController();
  private readonly log: (msg: string) => void;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly stepMs: number;

  constructor(service: ForgeService, o: CrateForgeOptions = {}) {
    this.service = service;
    const env = service.env;
    this.poolSize = envInt(env, 'FORGE_CRATE_POOL', 2, 0, 8);
    this.capUsd = Math.max(0, Number(envStr(env, 'FORGE_CRATE_SPEND_CAP_USD', '2')) || 0);
    this.estUsd = Math.max(0.001, Number(envStr(env, 'FORGE_CRATE_EST_USD', '0.12')) || 0.12);
    this.etaMs = envInt(env, 'FORGE_CRATE_ETA_MS', 30_000, 1000, 600_000);
    this.dir = join(service.store.dir, 'crate');
    this.conceptDir = join(this.dir, 'concepts');
    this.poolFile = join(this.dir, 'pool.json');
    mkdirSync(this.conceptDir, { recursive: true });
    this.log = o.log ?? service.log;
    this.sleep = o.sleep ?? defaultSleep;
    this.stepMs = o.stepMs ?? 650;
    this.pool = this.load();
  }

  get spentUsd(): number {
    return this.spent;
  }

  get poolCount(): number {
    return this.pool.length;
  }

  liveCapable(): boolean {
    if (this.service.mock) return false;
    const id = this.service.defaultGenerator('weapon');
    if (id === 'primitives') return false;
    const g = this.service.generators.get(id);
    return !!g && g.status(this.service.env, false).mode === 'live';
  }

  canSpend(): boolean {
    return this.spent + this.estUsd <= this.capUsd + 1e-9;
  }

  status(): { pool: number; poolSize: number; spentUsd: number; capUsd: number; live: boolean } {
    return { pool: this.pool.length, poolSize: this.poolSize, spentUsd: Math.round(this.spent * 1e4) / 1e4, capUsd: this.capUsd, live: this.liveCapable() };
  }

  start(): void {
    this.topUp();
  }

  close(): void {
    this.stop.abort(new Error('forge shutting down'));
  }

  conceptPath(name: string): string | null {
    const m = CRATE_CONCEPT_RE.exec(name);
    if (!m) return null;
    const p = join(this.conceptDir, `${m[1]}.${m[2]}`);
    return existsSync(p) ? p : null;
  }

  saveConcept(dataUrl: string): string {
    const m = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) return '';
    const ext = MIME_EXT[m[1]!.toLowerCase()];
    if (!ext) return '';
    const bytes = Buffer.from(m[2]!, 'base64');
    if (bytes.length === 0 || bytes.length > 4_000_000) return '';
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
    const file = join(this.conceptDir, `${id}.${ext}`);
    if (!existsSync(file)) writeFileSync(file, bytes);
    return `/api/forge/crate/concept/${id}.${ext}`;
  }

  private load(): PoolEntry[] {
    if (!existsSync(this.poolFile)) return [];
    try {
      const raw = JSON.parse(readFileSync(this.poolFile, 'utf8')) as { entries?: unknown };
      const list = Array.isArray(raw.entries) ? (raw.entries as PoolEntry[]) : [];
      return list.filter(
        e =>
          e &&
          typeof e.prompt === 'string' &&
          isCratePrompt(e.prompt) &&
          e.result &&
          ASSET_ID_RE.test(e.result.id) &&
          existsSync(this.service.store.glbPath(e.result.id)) &&
          (e.conceptUrl === '' || !!this.conceptPath(e.conceptUrl.split('/').pop() ?? '')),
      );
    } catch {
      return [];
    }
  }

  private persist(): void {
    const tmp = `${this.poolFile}.tmp`;
    writeFileSync(tmp, JSON.stringify({ entries: this.pool }, null, 2));
    renameSync(tmp, this.poolFile);
  }

  topUp(): Promise<void> {
    if (this.filling) return this.filling;
    if (this.pool.length >= this.poolSize || !this.liveCapable() || !this.canSpend()) return Promise.resolve();
    this.filling = (async () => {
      while (this.pool.length < this.poolSize && this.liveCapable() && this.canSpend() && !this.stop.signal.aborted) {
        const seed = this.nextSeeds.shift() ?? randomInt(0, 0xffffffff);
        const { prompt } = cratePrompt(seed);
        let conceptUrl = '';
        try {
          this.log(`crate: pre-forging "${prompt}" (pool ${this.pool.length}/${this.poolSize}, spent $${this.spent.toFixed(3)} of $${this.capUsd.toFixed(2)})`);
          const r = await this.service.generate({ prompt, concept: true }, (_m, ev) => {
            if (ev.image) conceptUrl = this.saveConcept(ev.image) || conceptUrl;
          });
          if (!r.cached) this.spent += r.costUsd;
          if (r.generator !== this.service.defaultGenerator('weapon')) {
            this.log(`crate: pre-forge fell back to ${r.generator}; not pooling it`);
            break;
          }
          const { receipt: _r, ...result } = r;
          this.pool.push({ seed, prompt, result, conceptUrl });
          this.persist();
        } catch (e) {
          this.log(`crate: pre-forge failed: ${scrubSecrets((e as Error).message ?? String(e), this.service.env)}`);
          break;
        }
      }
    })().finally(() => {
      this.filling = null;
    });
    return this.filling;
  }

  private sign(req: CrateRequest, p: Picked): CrateDelivery {
    const key = envStr(this.service.env, 'FORGE_RECEIPT_KEY', '');
    if (!key) throw new Error('crate receipts are not configured (no FORGE_RECEIPT_KEY)');
    const stats = clampWeapon(p.stats);
    const statsJson = JSON.stringify(stats);
    const receipt = signReceipt(
      key,
      { kind: 'weapon', owner: req.owner, glbUrl: p.glbUrl, generator: p.generator, payload: cratePayload(req.useId, req.seed, p.prompt, statsJson) },
      Date.now() + RECEIPT_TTL_MS,
    );
    return { useId: req.useId, seed: req.seed, prompt: p.prompt, stats, statsJson, glbUrl: p.glbUrl, generator: p.generator, source: p.source, conceptUrl: p.conceptUrl, costUsd: p.costUsd, receipt };
  }

  private starter(seed: number): Picked {
    const { prompt } = cratePrompt(seed);
    const list = loadStarter('weapon').filter(e => e.stats && isGeneratorId(e.generator));
    if (!list.length) throw new Error('no starter weapons to fall back to');
    const hit = pickStarter('weapon', prompt);
    const e = hit && hit.stats ? hit : list[seed % list.length]!;
    return { prompt, stats: clampWeapon({ ...e.stats, name: e.name }), glbUrl: e.glbUrl, generator: e.generator, source: 'starter', conceptUrl: '', costUsd: 0 };
  }

  private async synthetic(emit: (ev: CrateEvent) => void, conceptUrl: string, signal: AbortSignal): Promise<void> {
    const step = this.stepMs;
    emit({ type: 'stage', stage: 'concept', message: conceptUrl ? 'concept recovered from the vault' : 'sketching the silhouette', ...(conceptUrl ? { conceptUrl } : {}) });
    await this.sleep(step, signal);
    emit({ type: 'stage', stage: 'queued', message: 'queued at the forge' });
    await this.sleep(step, signal);
    emit({ type: 'stage', stage: 'in_progress', message: 'forging the mesh', etaMs: step * 3 });
    await this.sleep(step * 3, signal);
    emit({ type: 'stage', stage: 'download', message: 'hauling it out of the fire' });
    await this.sleep(step, signal);
  }

  private async live(req: CrateRequest, emit: (ev: CrateEvent) => void, signal: AbortSignal): Promise<Picked | null> {
    const { prompt } = cratePrompt(req.seed);
    const requested = this.service.defaultGenerator('weapon');
    let at = -1;
    let conceptUrl = '';
    const advance = (stage: CrateStage, message: string, extra: { etaMs?: number; conceptUrl?: string } = {}): void => {
      const i = crateStageIndex(stage);
      if (stage === 'done' || i < at || (i === at && !extra.conceptUrl)) return;
      at = i;
      emit({ type: 'stage', stage, message, ...extra });
    };
    try {
      const r = await this.service.generate(
        { prompt, concept: true },
        (message, ev) => {
          if (ev.image) {
            conceptUrl = this.saveConcept(ev.image) || conceptUrl;
            advance('concept', 'concept painted', conceptUrl ? { conceptUrl } : {});
            return;
          }
          const st = crateStageFromMessage(message, ev.stage);
          if (st) advance(st, message.slice(0, 120), st === 'in_progress' ? { etaMs: this.etaMs } : {});
        },
        signal,
      );
      if (!r.cached) this.spent += r.costUsd;
      if (r.generator !== requested) {
        this.log(`crate: live forge fell back to ${r.generator}; using a starter weapon`);
        return null;
      }
      return { prompt, stats: r.stats, glbUrl: r.glbUrl, generator: r.generator, source: 'live', conceptUrl, costUsd: r.costUsd };
    } catch (e) {
      if (signal.aborted) throw e;
      this.log(`crate: live forge failed: ${scrubSecrets((e as Error).message ?? String(e), this.service.env)}`);
      return null;
    }
  }

  private async produce(req: CrateRequest, emit: (ev: CrateEvent) => void, signal: AbortSignal): Promise<CrateDelivery> {
    const sig = AbortSignal.any([signal, this.stop.signal]);
    const live = this.liveCapable();
    if (live && this.pool.length > 0) {
      const i = req.seed % this.pool.length;
      const e = this.pool.splice(i, 1)[0]!;
      this.persist();
      this.nextSeeds.push(req.seed);
      void this.topUp();
      this.log(`crate: use ${req.useId} drew "${e.prompt}" from the pool (${this.pool.length} left)`);
      await this.synthetic(emit, e.conceptUrl, sig);
      return this.sign(req, { prompt: e.prompt, stats: e.result.stats, glbUrl: e.result.glbUrl, generator: e.result.generator, source: 'pool', conceptUrl: e.conceptUrl, costUsd: 0 });
    }
    if (live && this.canSpend()) {
      this.log(`crate: use ${req.useId} forging live (spent $${this.spent.toFixed(3)} of $${this.capUsd.toFixed(2)})`);
      const picked = await this.live(req, emit, sig);
      if (picked) {
        void this.topUp();
        return this.sign(req, picked);
      }
    } else if (live) this.log(`crate: spend cap $${this.capUsd.toFixed(2)} reached; using starter weapons`);
    await this.synthetic(emit, '', sig);
    return this.sign(req, this.starter(req.seed));
  }

  deliver(req: CrateRequest, emit: (ev: CrateEvent) => void, signal: AbortSignal): Promise<CrateDelivery> {
    const now = Date.now();
    for (const [k, v] of this.done) if (now - v.at > 20 * 60_000) this.done.delete(k);
    const key = `${req.useId}:${req.seed}:${req.owner}`;
    const prev = this.done.get(key);
    if (prev) return prev.p;
    const p = this.produce(req, emit, signal);
    this.done.set(key, { at: now, p });
    p.catch(() => this.done.delete(key));
    return p;
  }
}
