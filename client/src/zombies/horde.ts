import { Frustum, Matrix4, Sphere, Vector3, type Camera, type Material, type Scene } from 'three';
import { INTERP_DELAY_MS, ZOMBIE_STATE_ATTACK, ZOMBIE_STATE_DEAD } from '@oh/shared';
import type { Snapshot } from '../net/interp.ts';
import type { ZombieView } from '../net/net.ts';
import { loadZombieAsset, type ZombieAsset } from './asset.ts';
import { FarHorde } from './far.ts';
import { eyeMaterial } from './look.ts';
import { ProceduralHorde } from './procedural.ts';
import { SkinnedPool } from './skinned.ts';
import { newTracked, type Tracked } from './tracked.ts';

export const HORDE_CAPACITY = 96;
export const ZOMBIE_INTERP_MS = INTERP_DELAY_MS;
export const HORDE_NEAR_MAX = 20;
export const HORDE_NEAR_DIST = 28;
const NEAR_HYSTERESIS = 2.5;

export type HordeMode = 'auto' | 'procedural';
export type HordeLod = 'procedural' | 'loading' | 'skinned';

export interface HordeOptions {
  mode?: HordeMode;
  nearMax?: number;
}

export interface ZombiePosition {
  id: string;
  x: number;
  y: number;
  z: number;
  dead: boolean;
}

function urlParam(name: string): string | null {
  if (typeof location === 'undefined') return null;
  return new URLSearchParams(location.search).get(name);
}

function modeFromUrl(): HordeMode {
  return urlParam('horde') === 'procedural' ? 'procedural' : 'auto';
}

function nearFromUrl(): number | undefined {
  const v = Number.parseInt(urlParam('hordeNear') ?? '', 10);
  return Number.isFinite(v) ? v : undefined;
}

function byScore(a: Tracked, b: Tracked): number {
  return a.score - b.score;
}

export class Horde {
  visible = 0;
  readonly positions: ZombiePosition[] = [];
  readonly mode: HordeMode;
  private readonly scene: Scene;
  private readonly nearMax: number;
  private readonly posPool: ZombiePosition[] = [];
  private readonly tracked = new Map<string, Tracked>();
  private readonly spare: Tracked[] = [];
  private readonly list: Tracked[] = [];
  private readonly near: Tracked[] = [];
  private readonly snap: Snapshot = { t: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, flags: 0 };
  private readonly frustum = new Frustum();
  private readonly projView = new Matrix4();
  private readonly camPos = new Vector3();
  private readonly sphere = new Sphere();
  private procedural: ProceduralHorde | null;
  private skinned: SkinnedPool | null = null;
  private far: FarHorde | null = null;
  private eyes: Material | null = null;
  private loading = false;
  private disposed = false;
  private frame = 0;
  private tick = 0;

  constructor(scene: Scene, opts: HordeOptions = {}) {
    this.scene = scene;
    this.mode = opts.mode ?? modeFromUrl();
    this.nearMax = Math.max(0, Math.min(HORDE_CAPACITY, opts.nearMax ?? nearFromUrl() ?? HORDE_NEAR_MAX));
    this.procedural = new ProceduralHorde(scene, HORDE_CAPACITY);
    if (this.mode !== 'procedural') {
      this.loading = true;
      loadZombieAsset().then(
        a => this.adopt(a),
        (err: unknown) => {
          this.loading = false;
          if (!this.disposed) console.warn('zombie model unavailable, keeping procedural horde', err);
        },
      );
    }
  }

  get lod(): HordeLod {
    if (this.skinned) return 'skinned';
    return this.loading ? 'loading' : 'procedural';
  }

  private adopt(asset: ZombieAsset): void {
    this.loading = false;
    if (this.disposed) return;
    try {
      this.eyes = eyeMaterial();
      this.skinned = new SkinnedPool(this.scene, asset, this.nearMax, this.eyes);
      this.far = new FarHorde(this.scene, asset, HORDE_CAPACITY, this.eyes);
    } catch (err) {
      this.skinned?.dispose(this.scene);
      this.far?.dispose(this.scene);
      this.eyes?.dispose();
      this.skinned = null;
      this.far = null;
      this.eyes = null;
      console.warn('zombie model could not be set up, keeping procedural horde', err);
      return;
    }
    if (this.procedural) {
      this.procedural.dispose(this.scene);
      this.procedural = null;
    }
    for (const t of this.tracked.values()) t.slot = -1;
  }

  flash(id: string): void {
    const t = this.tracked.get(id);
    if (!t) return;
    t.flash = 0.12;
    t.hitPending = true;
  }

  update(zombies: readonly ZombieView[], serverNow: number, dt: number, camera?: Camera): void {
    const tRender = serverNow - ZOMBIE_INTERP_MS;
    const now = performance.now();
    const tick = ++this.tick;
    this.frame++;
    const haveCam = !!camera;
    if (camera) {
      camera.updateMatrixWorld();
      this.camPos.setFromMatrixPosition(camera.matrixWorld);
      this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.projView);
    }
    const list = this.list;
    list.length = 0;
    this.positions.length = 0;
    const s = this.snap;
    for (const z of zombies) {
      if (list.length >= HORDE_CAPACITY) break;
      if (!z.buf.sample(tRender, s, 150)) {
        s.x = z.x;
        s.y = z.y;
        s.z = z.z;
        s.yaw = 0;
      }
      let t = this.tracked.get(z.id);
      if (!t) {
        t = this.spare.pop() ?? newTracked();
        t.id = z.id;
        t.phase = (Number(z.id) % 17) * 0.37;
        t.lastX = s.x;
        t.lastZ = s.z;
        t.speed = 0;
        t.attack = 0;
        t.flash = 0;
        t.hitPending = false;
        t.slot = -1;
        this.tracked.set(z.id, t);
      }
      t.seen = tick;
      t.kind = z.kind;
      t.state = z.state;
      t.dead = z.state === ZOMBIE_STATE_DEAD;
      t.deadAtMs = z.deadAtMs;
      t.serverSpeed = z.speed;
      t.x = s.x;
      t.y = s.y;
      t.z = s.z;
      t.yaw = s.yaw;
      const moved = Math.hypot(s.x - t.lastX, s.z - t.lastZ);
      t.lastX = s.x;
      t.lastZ = s.z;
      const step = Math.min(moved, 0.5);
      t.phase += step * 3.2 + dt * 0.6;
      if (dt > 0) t.speed += (step / dt - t.speed) * Math.min(1, dt * 6);
      t.attack = !t.dead && t.state === ZOMBIE_STATE_ATTACK ? (t.attack + dt * 6.5) % (Math.PI * 2) : 0;
      t.flash = Math.max(0, t.flash - dt);
      t.dist = haveCam ? Math.hypot(s.x - this.camPos.x, s.z - this.camPos.z) : 0;
      const i = list.length;
      const p = this.posPool[i] ?? (this.posPool[i] = { id: '', x: 0, y: 0, z: 0, dead: false });
      p.id = t.id;
      p.x = s.x;
      p.y = s.y;
      p.z = s.z;
      p.dead = t.dead;
      this.positions.push(p);
      list.push(t);
    }
    for (const t of this.tracked.values()) {
      if (t.seen === tick) continue;
      if (t.slot >= 0 && this.skinned) this.skinned.release(t.slot);
      t.slot = -1;
      this.tracked.delete(t.id);
      this.spare.push(t);
    }
    this.visible = this.skinned && this.far ? this.renderLod(list, dt, now, haveCam) : this.renderProcedural(list, now);
    for (const t of list) t.hitPending = false;
  }

  private renderProcedural(list: readonly Tracked[], now: number): number {
    const p = this.procedural;
    if (!p) return 0;
    p.begin();
    for (const t of list) p.add(t, now);
    return p.end();
  }

  private renderLod(list: readonly Tracked[], dt: number, now: number, haveCam: boolean): number {
    const skinned = this.skinned!;
    const far = this.far!;
    const near = this.near;
    near.length = 0;
    for (const t of list) {
      t.want = false;
      const held = t.slot >= 0;
      if (t.dead && !held) continue;
      const limit = HORDE_NEAR_DIST + (held ? NEAR_HYSTERESIS : 0);
      if (t.dist > limit) continue;
      t.score = t.dist - (held ? NEAR_HYSTERESIS : 0) + (t.dead ? 4 : 0);
      near.push(t);
    }
    near.sort(byScore);
    const take = Math.min(near.length, this.nearMax);
    for (let i = 0; i < take; i++) near[i]!.want = true;
    for (const t of list) {
      if (t.slot >= 0 && !t.want) {
        skinned.release(t.slot);
        t.slot = -1;
      }
    }
    for (let i = 0; i < take; i++) {
      const t = near[i]!;
      if (t.slot < 0) t.slot = skinned.acquire();
    }
    const frustum = haveCam ? this.frustum : null;
    far.begin();
    let drawn = 0;
    for (const t of list) {
      if (t.slot >= 0) {
        skinned.drive(t, dt, now, this.frame, frustum);
        drawn++;
        continue;
      }
      drawn++;
      if (frustum) {
        this.sphere.center.set(t.x, t.y + 0.95, t.z);
        this.sphere.radius = 1.45;
        if (!frustum.intersectsSphere(this.sphere)) continue;
      }
      far.add(t, now);
    }
    far.end();
    return drawn;
  }

  dispose(scene: Scene): void {
    this.disposed = true;
    if (this.procedural) {
      this.procedural.dispose(scene);
      this.procedural = null;
    }
    if (this.skinned) {
      this.skinned.dispose(scene);
      this.skinned = null;
    }
    if (this.far) {
      this.far.dispose(scene);
      this.far = null;
    }
    this.eyes?.dispose();
    this.eyes = null;
    this.tracked.clear();
    this.positions.length = 0;
    this.visible = 0;
  }
}
