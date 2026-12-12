import type { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import {
  CRATE_COOLDOWN_MS,
  CRATE_COST,
  CRATE_KEY,
  CRATE_PHASE_FORGING,
  CRATE_PHASE_READY,
  CRATE_RANGE,
  CRATE_STAGE_LABEL,
  CRATE_TAKE_RANGE,
  CRATE_SPOTS,
  type CrateEvent,
  type CrateSpot,
  crateActive,
  crateInRange,
  isCrateStage,
} from '@oh/shared';
import type { DbConnection } from '../../bindings/index.ts';
import type { Net } from '../../net/net.ts';
import { CrateOverlay } from './overlay.ts';
import { forgeCrate } from './stream.ts';
import { type CrateFrame, type CrateRowView, CrateView } from './view.ts';

export interface CrateHost {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  readonly net: Net;
  readonly manifest: { id: string } | null;
  readonly move: { pos: { x: number; y: number; z: number } };
  slots: { primary: bigint | null; secondary: bigint | null };
}

export interface CrateDebug {
  mapId: string;
  spots: readonly CrateSpot[];
  cost: number;
  points: number;
  near: number;
  prompt: string;
  toast: string;
  toasts: string[];
  rows: { id: string; crateIdx: number; phase: number; stage: string; prompt: string; source: string; weaponId: string; mine: boolean; mode: string; ring: number }[];
  stagesSeen: Record<string, string[]>;
  forgeStages: Record<string, string[]>;
  errors: string[];
}

interface ForgeJob {
  abort: AbortController;
  stage: string;
}

const usToMs = (v: bigint): number => Number(v / 1000n);
const ENDED_KEEP_MS = 30_000;

function rowView(r: {
  id: bigint;
  matchId: number;
  crateIdx: number;
  opener: { toHexString(): string };
  seed: number;
  phase: number;
  stage: string;
  etaMs: number;
  stageAt: bigint;
  prompt: string;
  conceptUrl: string;
  source: string;
  weaponId: bigint;
  cost: number;
  startedAt: bigint;
  readyAt: bigint;
  expiresAt: bigint;
  endedAt: bigint;
}): CrateRowView {
  return {
    id: r.id,
    matchId: r.matchId,
    crateIdx: r.crateIdx,
    opener: r.opener.toHexString(),
    seed: r.seed,
    phase: r.phase,
    stage: r.stage,
    etaMs: r.etaMs,
    stageAtMs: usToMs(r.stageAt),
    prompt: r.prompt,
    conceptUrl: r.conceptUrl,
    source: r.source,
    weaponId: r.weaponId,
    cost: r.cost,
    startedAtMs: usToMs(r.startedAt),
    readyAtMs: usToMs(r.readyAt),
    expiresAtMs: usToMs(r.expiresAt),
    endedAtMs: usToMs(r.endedAt),
  };
}

function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return typeof e === 'string' ? e : 'request failed';
}

export class CrateSystem {
  readonly overlay: CrateOverlay;
  private readonly host: CrateHost;
  private readonly base: string;
  private views: CrateView[] = [];
  private mapId = '';
  private conn: DbConnection | null = null;
  private matchId = -1;
  private useHandle: { unsubscribe(): void } | null = null;
  private readonly jobs = new Map<string, ForgeJob>();
  private readonly toasted = new Set<string>();
  private readonly forgeStages = new Map<string, string[]>();
  private readonly toasts: string[] = [];
  private readonly errors: string[] = [];
  private pending = false;
  private near = -1;
  private disposed = false;

  constructor(host: CrateHost, parent: HTMLElement = document.body, base?: string) {
    this.host = host;
    this.base = base ?? new URLSearchParams(location.search).get('forge') ?? '';
    this.overlay = new CrateOverlay(parent);
    host.renderer.localClippingEnabled = true;
  }

  private ensureConn(): DbConnection | null {
    const conn = this.host.net.conn;
    if (conn === this.conn) return conn;
    this.conn = conn;
    this.matchId = -1;
    this.useHandle = null;
    if (!conn) return null;
    try {
      conn.subscriptionBuilder().subscribe(['SELECT * FROM crate_config', 'SELECT * FROM crate_purse']);
    } catch (e) {
      this.note(`subscribe: ${errText(e)}`);
    }
    return conn;
  }

  private ensureScope(conn: DbConnection): void {
    const id = this.host.net.localMatchId;
    if (id === this.matchId) return;
    this.matchId = id;
    const prev = this.useHandle;
    this.useHandle = null;
    if (prev) {
      try {
        prev.unsubscribe();
      } catch (e) {
        this.note(`unsubscribe: ${errText(e)}`);
      }
    }
    if (id === 0) return;
    try {
      this.useHandle = conn.subscriptionBuilder().subscribe([`SELECT * FROM crate_use WHERE match_id = ${id}`]);
    } catch (e) {
      this.note(`subscribe: ${errText(e)}`);
    }
  }

  private ensureViews(): void {
    const id = this.host.manifest?.id ?? '';
    if (id === this.mapId) return;
    this.mapId = id;
    for (const v of this.views) {
      for (const o of v.scene) this.host.scene.remove(o);
      v.dispose();
    }
    this.views = [];
    const spots = CRATE_SPOTS[id] ?? [];
    spots.forEach((s, i) => {
      const v = new CrateView(i, s);
      v.onReveal = r => this.revealed(r);
      for (const o of v.scene) this.host.scene.add(o);
      this.views.push(v);
    });
  }

  private note(msg: string): void {
    this.errors.push(msg);
    if (this.errors.length > 20) this.errors.shift();
  }

  private toast(text: string, ms = 6000): void {
    this.overlay.toast(text, ms);
    this.toasts.push(text);
    if (this.toasts.length > 20) this.toasts.shift();
  }

  private revealed(r: CrateRowView): void {
    const k = r.id.toString();
    if (this.toasted.has(k)) return;
    this.toasted.add(k);
    this.toast(`The crate forged: ${r.prompt}`, 7000);
  }

  get cost(): number {
    let cost = CRATE_COST;
    if (this.conn) for (const c of this.conn.db.crateConfig.iter()) if (c.id === 1) cost = c.cost;
    return cost;
  }

  get points(): number {
    const me = this.host.net.me;
    if (!me) return 0;
    let spent = 0;
    if (this.conn) for (const p of this.conn.db.cratePurse.iter()) if (p.identity.toHexString() === this.host.net.localId) spent = p.spent;
    return Math.max(0, me.score - Math.min(me.score, spent));
  }

  private rows(): Map<number, CrateRowView> {
    const out = new Map<number, CrateRowView>();
    if (!this.conn || this.matchId <= 0) return out;
    for (const r of this.conn.db.crateUse.iter()) {
      if (r.matchId !== this.matchId) continue;
      const v = rowView(r);
      const cur = out.get(v.crateIdx);
      if (!cur || v.id > cur.id) out.set(v.crateIdx, v);
    }
    return out;
  }

  private now(): number {
    return this.host.net.clock.toServer(performance.now());
  }

  private nearest(): number {
    const p = this.host.move.pos;
    let best = -1;
    let bestD = Infinity;
    for (const v of this.views) {
      const range = v.row?.phase === CRATE_PHASE_READY ? CRATE_TAKE_RANGE : CRATE_RANGE;
      if (!crateInRange(v.spot, p, range)) continue;
      const d = Math.hypot(p.x - v.spot.pos[0], p.z - v.spot.pos[2]);
      if (d < bestD) {
        bestD = d;
        best = v.idx;
      }
    }
    return best;
  }

  key(code: string): boolean {
    if (code !== CRATE_KEY || this.disposed) return false;
    const idx = this.near;
    if (idx < 0 || this.pending) return false;
    const conn = this.conn;
    const me = this.host.net.me;
    if (!conn || !me || !me.alive) return false;
    const v = this.views[idx];
    if (!v) return false;
    const r = v.row;
    if (r && r.phase === CRATE_PHASE_READY && v.mode === 'ready') {
      if (r.opener !== this.host.net.localId) {
        this.toast('Only the opener can take this weapon', 2500);
        return true;
      }
      this.pending = true;
      conn.reducers
        .takeCrate({ useId: r.id })
        .then(() => {
          this.host.slots = { ...this.host.slots, primary: r.weaponId };
          const w = this.host.net.weapon(r.weaponId);
          this.toast(`Equipped ${w?.name ?? 'forged weapon'} as primary`, 3500);
        })
        .catch(e => this.toast(`Take failed: ${errText(e)}`, 3500))
        .finally(() => (this.pending = false));
      return true;
    }
    if (r && crateActive(r.phase)) return true;
    this.pending = true;
    conn.reducers
      .openCrate({ crateIdx: idx })
      .catch(e => this.toast(`Forge Crate: ${errText(e)}`, 3500))
      .finally(() => (this.pending = false));
    return true;
  }

  private startJob(conn: DbConnection, r: CrateRowView): void {
    const k = r.id.toString();
    if (this.jobs.has(k)) return;
    const job: ForgeJob = { abort: new AbortController(), stage: 'opening' };
    this.jobs.set(k, job);
    const seen: string[] = [];
    this.forgeStages.set(k, seen);
    if (this.forgeStages.size > 8) this.forgeStages.delete(this.forgeStages.keys().next().value as string);
    const onStage = (ev: Extract<CrateEvent, { type: 'stage' }>) => {
      if (!isCrateStage(ev.stage)) return;
      if (!seen.includes(ev.stage)) seen.push(ev.stage);
      this.views[r.crateIdx]?.noteStage(r.id, ev.stage);
      this.overlay.setStage(ev.stage, CRATE_STAGE_LABEL[ev.stage]);
      if (ev.stage === 'opening' || ev.stage === 'done' || ev.stage === job.stage) return;
      job.stage = ev.stage;
      conn.reducers.crateStage({ useId: r.id, stage: ev.stage, etaMs: Math.max(0, Math.round(ev.etaMs ?? 0)), conceptUrl: ev.conceptUrl ?? '' }).catch(e => this.note(`stage: ${errText(e)}`));
    };
    this.overlay.showForge(true);
    this.overlay.setStage('opening', CRATE_STAGE_LABEL.opening);
    forgeCrate(this.base, { useId: k, seed: r.seed, owner: this.host.net.localId }, onStage, job.abort.signal)
      .then(d => {
        if (!seen.includes('done')) seen.push('done');
        this.views[r.crateIdx]?.noteStage(r.id, 'done');
        this.overlay.setStage('done', CRATE_STAGE_LABEL.done);
        return conn.reducers.crateDeliver({
          useId: r.id,
          prompt: d.prompt,
          statsJson: d.statsJson,
          glbUrl: d.glbUrl,
          generator: d.generator,
          source: d.source,
          conceptUrl: d.conceptUrl,
          receipt: d.receipt,
        });
      })
      .catch(e => {
        if (job.abort.signal.aborted) return;
        this.note(`forge: ${errText(e)}`);
        this.toast(`The crate fizzled: ${errText(e)}`, 4000);
        conn.reducers.crateFail({ useId: r.id }).catch(err => this.note(`fail: ${errText(err)}`));
      })
      .finally(() => {
        setTimeout(() => this.overlay.showForge(false), 900);
      });
  }

  private promptFor(v: CrateView | undefined, now: number): { key: string; text: string; tone: 'ok' | 'warn' } {
    const me = this.host.net.me;
    if (!v || !me || !me.alive) return { key: '', text: '', tone: 'ok' };
    const r = v.row;
    if (r && r.phase === CRATE_PHASE_READY) {
      if (v.mode !== 'ready') return { key: '', text: 'Materializing…', tone: 'ok' };
      if (r.opener !== this.host.net.localId) return { key: '', text: 'Forged for another player', tone: 'warn' };
      const w = this.host.net.weapon(r.weaponId);
      return { key: 'E', text: ` Take ${w?.name ?? 'forged weapon'}`, tone: 'ok' };
    }
    if (r && r.phase === CRATE_PHASE_FORGING) return { key: '', text: r.opener === this.host.net.localId ? 'Forging your weapon…' : 'Forge Crate in use', tone: 'warn' };
    if (r && r.endedAtMs > 0 && now - r.endedAtMs < CRATE_COOLDOWN_MS) {
      const s = Math.ceil((CRATE_COOLDOWN_MS - (now - r.endedAtMs)) / 1000);
      return { key: '', text: `Forge Crate cooling down · ${s}s`, tone: 'warn' };
    }
    const cost = this.cost;
    const pts = this.points;
    if (pts < cost) return { key: 'E', text: ` Open Forge Crate (cost ${cost} points) · you have ${pts}`, tone: 'warn' };
    return { key: 'E', text: ` Open Forge Crate (cost ${cost} points)`, tone: 'ok' };
  }

  update(dt: number): void {
    if (this.disposed) return;
    const perf = performance.now();
    this.ensureViews();
    const conn = this.ensureConn();
    if (conn) this.ensureScope(conn);
    const now = this.now();
    const rows = this.rows();
    const localId = this.host.net.localId;
    if (conn) {
      for (const r of rows.values()) if (r.phase === CRATE_PHASE_FORGING && r.opener === localId) this.startJob(conn, r);
    }
    for (const [k, job] of this.jobs) {
      let live = false;
      for (const r of rows.values()) if (r.id.toString() === k && r.phase === CRATE_PHASE_FORGING) live = true;
      if (!live && job.stage !== 'gone') {
        const anyRow = [...rows.values()].some(r => r.id.toString() === k);
        if (!anyRow && this.matchId > 0) {
          job.abort.abort();
          job.stage = 'gone';
        }
      }
    }
    const frame: CrateFrame = {
      now,
      perf,
      dt,
      camera: this.host.camera,
      localId,
      base: this.base,
      weapon: id => {
        const w = this.host.net.weapon(id);
        return w ? { glbUrl: w.glbUrl, name: w.name, weaponClass: w.stats.weaponClass } : undefined;
      },
    };
    for (const v of this.views) {
      const r = rows.get(v.idx) ?? null;
      const keep = r && (crateActive(r.phase) || now - r.endedAtMs < ENDED_KEEP_MS) ? r : null;
      v.update(keep, frame);
    }
    this.near = this.nearest();
    const p = this.promptFor(this.views[this.near], now);
    this.overlay.setPrompt(p.key, p.text, p.tone);
    this.overlay.update(perf);
  }

  debugState(): CrateDebug {
    const stagesSeen: Record<string, string[]> = {};
    for (const v of this.views) for (const [k, s] of v.stagesSeen) stagesSeen[k] = [...s];
    const forgeStages: Record<string, string[]> = {};
    for (const [k, s] of this.forgeStages) forgeStages[k] = [...s];
    const localId = this.host.net.localId;
    return {
      mapId: this.mapId,
      spots: CRATE_SPOTS[this.mapId] ?? [],
      cost: this.cost,
      points: this.points,
      near: this.near,
      prompt: this.overlay.root.querySelector('[data-testid="crate-prompt"]')?.textContent ?? '',
      toast: this.overlay.toastText,
      toasts: [...this.toasts],
      rows: this.views
        .filter(v => v.row)
        .map(v => {
          const r = v.row!;
          return { id: r.id.toString(), crateIdx: r.crateIdx, phase: r.phase, stage: r.stage, prompt: r.prompt, source: r.source, weaponId: r.weaponId.toString(), mine: r.opener === localId, mode: v.mode, ring: v.ringFraction };
        }),
      stagesSeen,
      forgeStages,
      errors: [...this.errors],
    };
  }

  dispose(): void {
    this.disposed = true;
    for (const job of this.jobs.values()) job.abort.abort();
    this.jobs.clear();
    try {
      this.useHandle?.unsubscribe();
    } catch (e) {
      this.note(`unsubscribe: ${errText(e)}`);
    }
    for (const v of this.views) {
      for (const o of v.scene) this.host.scene.remove(o);
      v.dispose();
    }
    this.views = [];
    this.overlay.dispose();
  }
}
