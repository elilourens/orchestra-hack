import { PointLight, Vector3, type Camera, type Color, type Fog, type FogExp2, type Object3D, type Scene } from 'three';
import { newRayHit, type BvhWorld, type RayHit } from '../map/collision.ts';
import { DECAL_CRACK, DECAL_DENT, DECAL_FROST, DECAL_GOO, DECAL_HOLE, DECAL_PAW, DECAL_SCORCH, DECAL_SPLINTER, DecalPool } from './decals.ts';
import { Motes } from './motes.ts';
import {
  MODE_BEAM,
  MODE_BILLBOARD,
  MODE_PLANE,
  MODE_STREAK,
  ParticlePool,
  SH_BISCUIT,
  SH_BOLT,
  SH_BONE,
  SH_BUBBLE,
  SH_CASING,
  SH_CHUNK,
  SH_FLAKE,
  SH_FLAME,
  SH_FUR,
  SH_GLOW,
  SH_GOO,
  SH_PAW,
  SH_RING,
  SH_SHARD,
  SH_SMOKE,
  SH_SPARK,
  SH_STAR,
  type ParticleState,
} from './particles.ts';
import { profileFor, profileHex, type Element, type Rgb, type VfxProfile, type WeaponLike } from './profile.ts';
import { VFX_BUDGETS, readVfxOptions, saveVfxOptions, type VfxBudget, type VfxOptions } from './settings.ts';
import { LiveSprites, SP_BOLT, SP_FLARE, SP_ORB, SP_SHARD, SP_SKULL } from './sprites.ts';
import { SURF_FLESH, SURF_FUR, SURF_GLASS, SURF_METAL, SURF_SOFT, SURF_STONE, SURF_WET, SURF_WOOD, type SurfaceId } from './surface.ts';

export type VfxEventType = 'hit' | 'kill' | 'weapon' | 'explosion';

export interface VfxHitDetail {
  target: 'zombie' | 'player' | 'world';
  zone: 'head' | 'body';
  killed: boolean;
  local: boolean;
  color: string;
  element: Element;
}

export interface VfxWeaponDetail {
  name: string;
  element: Element;
  color: string;
  archetype: string;
}

const TAU = Math.PI * 2;

function rnd(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

export class Vfx {
  readonly events = new EventTarget();
  timeScale = 1;
  impacts = 0;
  private skip = 0;
  readonly profiles = new Map<string, VfxProfile>();
  private readonly add: ParticlePool;
  private readonly alpha: ParticlePool;
  private readonly decals: DecalPool;
  private readonly sprites: LiveSprites;
  private motes: Motes | null = null;
  private vmAdd: ParticlePool | null = null;
  private vmAlpha: ParticlePool | null = null;
  private readonly lights: PointLight[] = [];
  private readonly lightLife: Float32Array;
  private readonly lightDur: Float32Array;
  private readonly lightPow: Float32Array;
  private readonly scene: Scene;
  private readonly budget: VfxBudget;
  private opts: VfxOptions;
  private density = 1;
  private world: BvhWorld | null = null;
  private trauma = 0;
  private time = 0;
  private heat = 0;
  private heatProfile: VfxProfile | null = null;
  private readonly vmMuzzle = new Vector3();
  private readonly hit: RayHit = newRayHit();
  private readonly v = new Vector3();
  private readonly w = new Vector3();
  private readonly camPos = new Vector3();
  private litLevel = 1;

  constructor(scene: Scene, base: 'low' | 'high', overrides: Partial<VfxOptions> = {}) {
    this.scene = scene;
    this.opts = { ...readVfxOptions(base), ...overrides };
    this.budget = VFX_BUDGETS[this.opts.quality];
    this.add = new ParticlePool(this.budget.additive, true, 6);
    this.alpha = new ParticlePool(this.budget.alpha, false, 5);
    this.add.setNear(0.15, 0.7, 1.2);
    this.alpha.setNear(0.3, 1.2, 1.2);
    this.decals = new DecalPool(this.budget.decals);
    this.sprites = new LiveSprites(this.budget.projectiles);
    this.alpha.attach(scene);
    this.add.attach(scene);
    this.decals.attach(scene);
    this.sprites.attach(scene);
    const nl = this.budget.lights;
    this.lightLife = new Float32Array(nl);
    this.lightDur = new Float32Array(nl).fill(1);
    this.lightPow = new Float32Array(nl);
    for (let i = 0; i < nl; i++) {
      const l = new PointLight(0xffaa55, 0, 9, 2);
      l.castShadow = false;
      l.position.set(0, -1000, 0);
      scene.add(l);
      this.lights.push(l);
    }
    this.applyOptions();
  }

  get options(): Readonly<VfxOptions> {
    return this.opts;
  }

  setOptions(o: Partial<VfxOptions>, persist = false): void {
    this.opts = { ...this.opts, ...o };
    if (persist && o.reduceEffects !== undefined) saveVfxOptions({ reduceEffects: o.reduceEffects });
    this.applyOptions();
  }

  private applyOptions(): void {
    const q = VFX_BUDGETS[this.opts.quality];
    this.density = q.density * (this.opts.reduceEffects ? 0.4 : 1);
    this.decals.setLimit(this.opts.reduceEffects ? Math.min(24, q.decals) : q.decals);
    if (this.motes) this.motes.setCount(this.opts.reduceEffects ? 0 : Math.min(this.budget.motes, q.motes));
    if (this.opts.reduceEffects || this.opts.reducedMotion) this.trauma = 0;
  }

  private get lightsOn(): boolean {
    return this.lights.length > 0 && !this.opts.reduceEffects;
  }

  private n(k: number): number {
    const v = k * this.density;
    const f = Math.floor(v);
    return f + (Math.random() < v - f ? 1 : 0);
  }

  attachViewmodel(vmScene: Object3D): void {
    this.vmAdd = new ParticlePool(256, true, 10);
    this.vmAlpha = new ParticlePool(96, false, 9);
    this.vmAlpha.attach(vmScene);
    this.vmAdd.attach(vmScene);
  }

  setWorld(world: BvhWorld | null): void {
    this.world = world;
    this.add.clear();
    this.alpha.clear();
    this.decals.clear();
  }

  setAtmosphere(fog: Fog | FogExp2 | null, lit: number, flashlight: { color: Color; angle: number } | null): void {
    this.litLevel = lit;
    this.add.setFog(fog);
    this.alpha.setFog(fog);
    this.decals.setFog(fog);
    this.alpha.setLit(flashlight ? lit * 0.5 : lit);
    this.alpha.setFlash(flashlight ? flashlight.color : null, flashlight ? flashlight.angle : 0.5, 0.7);
    this.decals.setLit(lit);
    this.motes?.dispose();
    this.motes = null;
    if (flashlight && this.budget.motes > 0) {
      this.motes = new Motes(this.budget.motes, flashlight.color.clone().multiplyScalar(0.9), flashlight.angle * 0.85, 0.06);
      this.motes.attach(this.scene);
      this.applyOptions();
    }
  }

  profile(w: WeaponLike): VfxProfile {
    return profileFor(w);
  }

  emitWeapon(p: VfxProfile): void {
    const detail: VfxWeaponDetail = { name: p.name, element: p.element, color: profileHex(p), archetype: p.archetype };
    this.events.dispatchEvent(new CustomEvent<VfxWeaponDetail>('weapon', { detail }));
  }

  private emit(type: VfxEventType, detail: VfxHitDetail): void {
    this.events.dispatchEvent(new CustomEvent<VfxHitDetail>(type, { detail }));
  }

  private groundBelow(x: number, y: number, z: number): number {
    if (!this.world) return -1e5;
    const g = this.world.groundAt(x, y, z, 0.2);
    return g === null ? -1e5 : g + 0.02;
  }

  private wetAt(x: number, y: number, z: number): boolean {
    const zs = this.world?.wetZones;
    if (!zs) return false;
    for (const zn of zs) if (x >= zn.minX && x <= zn.maxX && z >= zn.minZ && z <= zn.maxZ && Math.abs(y - zn.y) < 0.35) return true;
    return false;
  }

  private sp(pool: ParticlePool, x: number, y: number, z: number): ParticleState {
    return pool.s.reset().pos(x, y, z);
  }

  private randDir(scale: number): Vector3 {
    let x = 0;
    let y = 0;
    let z = 0;
    let l = 2;
    while (l > 1 || l < 1e-4) {
      x = Math.random() * 2 - 1;
      y = Math.random() * 2 - 1;
      z = Math.random() * 2 - 1;
      l = x * x + y * y + z * z;
    }
    const k = scale / Math.sqrt(l);
    return this.v.set(x * k, y * k, z * k);
  }

  private lightPop(x: number, y: number, z: number, c: Rgb, power: number, dur: number, falloff = false): void {
    if (!this.lightsOn) return;
    let best = 0;
    let bestLife = Infinity;
    for (let i = 0; i < this.lights.length; i++) {
      if (this.lightLife[i]! < bestLife) {
        bestLife = this.lightLife[i]!;
        best = i;
      }
    }
    const cd = Math.hypot(x - this.camPos.x, y - this.camPos.y, z - this.camPos.z);
    const near = falloff ? Math.min(1, Math.max(0.25, (cd - 1) / 4)) : 1;
    const pw = power * near;
    const l = this.lights[best]!;
    l.position.set(x, y, z);
    l.color.setRGB(c[0], c[1], c[2]);
    this.lightLife[best] = dur;
    this.lightDur[best] = dur;
    this.lightPow[best] = pw;
    l.intensity = pw;
  }

  shake(amount: number, x?: number, y?: number, z?: number): void {
    if (this.opts.reducedMotion || this.opts.reduceEffects) return;
    let k = amount;
    if (x !== undefined && y !== undefined && z !== undefined) {
      const d = this.camPos.distanceTo(this.w.set(x, y, z));
      k *= Math.max(0, 1 - d / 22);
    }
    this.trauma = Math.min(0.6, this.trauma + k);
  }

  applyShake(camera: Camera): void {
    if (this.trauma <= 0.001) return;
    const t = this.time;
    const a = this.trauma * this.trauma * 0.06;
    camera.rotation.x += a * (Math.sin(t * 37.1) * 0.6 + Math.sin(t * 61.7) * 0.4);
    camera.rotation.y += a * (Math.sin(t * 41.3 + 1.7) * 0.6 + Math.sin(t * 73.9) * 0.4);
    camera.rotation.z += a * 0.5 * Math.sin(t * 29.3 + 0.4);
    camera.updateMatrixWorld();
  }

  viewmodelShot(p: VfxProfile, muzzle: Vector3): void {
    const add = this.vmAdd;
    const al = this.vmAlpha;
    if (!add || !al) return;
    this.vmMuzzle.copy(muzzle);
    const mx = muzzle.x;
    const my = muzzle.y;
    const mz = muzzle.z;
    const fs = Math.max(0.85, p.flashSize) * (this.opts.reduceEffects ? 0.7 : 1);
    const k = 0.75;
    const c = p.core;
    const g = p.glow;
    const life = 0.075;
    let s = this.sp(add, mx, my, mz).sz(0.18 * fs, 0.26 * fs).col(g[0] * k, g[1] * k, g[2] * k, 0.9);
    s.life = 0.09;
    s.shape = SH_GLOW;
    add.commit();
    switch (p.flash) {
      case 'star': {
        s = this.sp(add, mx, my, mz).sz(0.2 * fs, 0.26 * fs).col(c[0] * k, c[1] * k, c[2] * k, 1);
        s.shape = SH_STAR;
        s.life = life;
        s.seed = Math.random() * 0.25;
        add.commit();
        for (let i = 0; i < 4; i++) {
          s = this.sp(add, mx, my, mz).vel(rnd(-1, 1), rnd(-0.6, 1), -rnd(2.5, 4)).sz(0.02 * fs, 0.012).col(c[0] * k, c[1] * k, c[2] * k, 1);
          s.shape = SH_SPARK;
          s.mode = MODE_STREAK;
          s.stretch = 0.03;
          s.life = 0.05;
          add.commit();
        }
        break;
      }
      case 'cone': {
        for (let i = 0; i < 5; i++) {
          const sx = rnd(-0.35, 0.35);
          const sy = rnd(-0.3, 0.35);
          s = this.sp(add, mx, my, mz).vel(sx * 2, sy * 2, -rnd(3, 6)).sz(0.035 * fs, 0.02 * fs).col(c[0] * k, c[1] * k, c[2] * k, 1);
          s.shape = SH_SPARK;
          s.mode = MODE_STREAK;
          s.stretch = 0.035;
          s.life = life;
          add.commit();
        }
        s = this.sp(add, mx, my, mz - 0.04).sz(0.16 * fs, 0.13 * fs).col(c[0] * k, c[1] * k, c[2] * k, 1);
        s.shape = SH_STAR;
        s.seed = Math.random() * 0.25;
        s.life = 0.06;
        add.commit();
        break;
      }
      case 'ring': {
        s = this.sp(add, mx, my, mz - 0.03).axis(0, 0, 1).sz(0.04 * fs, 0.3 * fs).col(c[0] * k, c[1] * k, c[2] * k, 1);
        s.shape = SH_RING;
        s.mode = MODE_PLANE;
        s.life = 0.13;
        add.commit();
        s = this.sp(add, mx, my, mz - 0.08).axis(0, 0, 1).sz(0.02 * fs, 0.2 * fs).col(g[0] * k, g[1] * k, g[2] * k, 1);
        s.shape = SH_RING;
        s.mode = MODE_PLANE;
        s.life = 0.1;
        s.delay = 0.03;
        add.commit();
        break;
      }
      case 'puff': {
        s = this.sp(add, mx, my, mz).sz(0.25 * fs, 0.35 * fs).col(c[0] * k, c[1] * k, c[2] * k, 1);
        s.shape = SH_STAR;
        s.life = 0.07;
        add.commit();
        for (let i = 0; i < 4; i++) {
          s = this.sp(al, mx, my, mz).vel(rnd(-0.4, 0.4), rnd(0, 0.5), -rnd(0.8, 2)).sz(0.05, 0.3).col(p.smokeTint[0], p.smokeTint[1], p.smokeTint[2], 0.5);
          s.shape = SH_SMOKE;
          s.drag = 3;
          s.gravity = -0.4;
          s.life = rnd(0.5, 0.8);
          al.commit();
        }
        break;
      }
      case 'shards': {
        for (let i = 0; i < 7; i++) {
          s = this.sp(add, mx, my, mz).vel(rnd(-1.4, 1.4), rnd(-1, 1.4), -rnd(1.5, 3.5)).sz(0.035 * fs, 0.01).col(c[0] * k, c[1] * k, c[2] * k, 1);
          s.shape = SH_SHARD;
          s.mode = MODE_STREAK;
          s.stretch = 0.02;
          s.drag = 4;
          s.life = rnd(0.1, 0.18);
          add.commit();
        }
        s = this.sp(add, mx, my, mz).sz(0.12 * fs, 0.2 * fs).col(c[0] * k, c[1] * k, c[2] * k, 1);
        s.shape = SH_FLAKE;
        s.spin = 4;
        s.life = 0.12;
        add.commit();
        break;
      }
      case 'breath': {
        for (let i = 0; i < 8; i++) {
          s = this.sp(add, mx, my, mz).vel(rnd(-0.5, 0.5), rnd(-0.2, 0.6), -rnd(2, 5)).sz(0.05 * fs, 0.18 * fs).col(2.2 * k, 1.3 * k, 0.4 * k, 1).colEnd(1.0 * k, 0.2 * k, 0.04 * k, 0);
          s.shape = SH_FLAME;
          s.drag = 3;
          s.gravity = -1.5;
          s.life = rnd(0.12, 0.22);
          add.commit();
        }
        break;
      }
      case 'twang': {
        s = this.sp(add, mx, my, mz).axis(0, 0, 1).sz(0.03, 0.14).col(g[0] * k, g[1] * k, g[2] * k, 0.7);
        s.shape = SH_RING;
        s.mode = MODE_PLANE;
        s.life = 0.1;
        add.commit();
        break;
      }
    }
    if (p.casing !== 'none') {
      const shell = p.casing === 'shell';
      const bone = p.casing === 'bone';
      s = this.sp(al, mx - 0.02, my + 0.03, mz + 0.35).vel(rnd(1.2, 1.9), rnd(1.3, 2), rnd(0.2, 0.6)).sz(shell ? 0.03 : 0.018, shell ? 0.03 : 0.018);
      if (bone) s.col(0.95, 0.9, 0.78, 1).colEnd(0.95, 0.9, 0.78, 1);
      else if (shell) s.col(0.85, 0.18, 0.12, 1).colEnd(0.85, 0.18, 0.12, 1);
      else s.col(1.0, 0.74, 0.3, 1).colEnd(0.9, 0.6, 0.25, 1);
      s.shape = bone ? SH_BONE : SH_CASING;
      s.gravity = 6;
      s.spin = rnd(-22, 22);
      s.life = 0.55;
      s.emissive = 1;
      al.commit();
    }
    if (p.smoke > 0) {
      const ns = this.n(p.smoke * 2);
      for (let i = 0; i < ns; i++) {
        s = this.sp(al, mx + rnd(-0.01, 0.01), my, mz + rnd(-0.02, 0.02)).vel(rnd(-0.15, 0.15), rnd(0.05, 0.3), -rnd(0.1, 0.6)).sz(0.03, 0.16 + 0.1 * p.smoke).col(p.smokeTint[0], p.smokeTint[1], p.smokeTint[2], 0.22 + 0.15 * Math.min(1, p.smoke));
        s.shape = SH_SMOKE;
        s.drag = 2.5;
        s.gravity = -0.25;
        s.life = rnd(0.5, 0.9);
        s.emissive = 1;
        al.commit();
      }
    }
    if (p.heat) {
      this.heat = Math.min(1.5, this.heat + 0.07);
      this.heatProfile = p;
    }
  }

  muzzleWorld(p: VfxProfile, x: number, y: number, z: number, dx: number, dy: number, dz: number, local: boolean): void {
    const c = p.core;
    this.lightPop(x + dx * 0.3, y + dy * 0.3, z + dz * 0.3, p.light, Math.min(6, 4.5 * p.lightPower * p.flashSize), 0.08);
    if (local) {
      this.shake(p.shake);
      return;
    }
    const add = this.add;
    const fs = p.flashSize;
    let s = this.sp(add, x, y, z).sz(0.35 * fs, 0.5 * fs).col(c[0], c[1], c[2], 1);
    s.shape = p.flash === 'ring' ? SH_RING : SH_STAR;
    s.life = 0.08;
    add.commit();
    s = this.sp(add, x, y, z).sz(0.6 * fs, 0.8 * fs).col(p.glow[0], p.glow[1], p.glow[2], 0.8);
    s.shape = SH_GLOW;
    s.life = 0.1;
    add.commit();
    const jets = p.flash === 'breath' ? 8 : p.flash === 'cone' ? 4 : 2;
    for (let i = 0; i < jets; i++) {
      const r = this.randDir(0.25);
      s = this.sp(add, x, y, z).vel((dx + r.x) * 7, (dy + r.y) * 7, (dz + r.z) * 7).sz(p.flash === 'breath' ? 0.12 : 0.05, p.flash === 'breath' ? 0.4 : 0.03);
      if (p.flash === 'breath') {
        s.col(2.2, 1.2, 0.35, 1).colEnd(0.9, 0.2, 0.04, 0);
        s.shape = SH_FLAME;
        s.drag = 3;
        s.gravity = -1.5;
        s.life = rnd(0.25, 0.4);
      } else {
        s.col(c[0], c[1], c[2], 1);
        s.shape = SH_SPARK;
        s.mode = MODE_STREAK;
        s.stretch = 0.02;
        s.life = 0.06;
      }
      add.commit();
    }
    if (p.casing !== 'none') {
      s = this.sp(this.alpha, x - dz * 0.1, y, z + dx * 0.1).vel(-dz * 2 + rnd(-0.4, 0.4), rnd(1.5, 2.5), dx * 2 + rnd(-0.4, 0.4)).sz(0.02, 0.02).col(1, 0.74, 0.3, 1).colEnd(0.9, 0.6, 0.25, 1);
      s.shape = p.casing === 'bone' ? SH_BONE : SH_CASING;
      s.gravity = 9;
      s.spin = rnd(-18, 18);
      s.life = 0.7;
      s.emissive = 0.5;
      s.floor = this.groundBelow(x, y, z);
      this.alpha.commit();
    }
    const ns = this.n(p.smoke * 3);
    for (let i = 0; i < ns; i++) {
      s = this.sp(this.alpha, x + dx * 0.2, y + dy * 0.2, z + dz * 0.2).vel(dx * rnd(0.5, 1.5) + rnd(-0.2, 0.2), rnd(0.1, 0.4), dz * rnd(0.5, 1.5) + rnd(-0.2, 0.2)).sz(0.08, 0.5 + 0.3 * p.smoke).col(p.smokeTint[0], p.smokeTint[1], p.smokeTint[2], 0.35);
      s.shape = SH_SMOKE;
      s.drag = 2;
      s.gravity = -0.3;
      s.life = rnd(0.8, 1.4);
      this.alpha.commit();
    }
  }

  tracer(p: VfxProfile, ox: number, oy: number, oz: number, ex: number, ey: number, ez: number, local: boolean): void {
    const ax = ex - ox;
    const ay = ey - oy;
    const az = ez - oz;
    const len = Math.hypot(ax, ay, az);
    if (len < 0.3) return;
    const add = this.add;
    const c = p.core;
    const g = p.glow;
    const wmul = local ? 1 : 1.3;
    const beam = (width: number, speed: number, seg: number, life: number, r: number, gg: number, b: number, a: number, delay = 0) => {
      const s = this.sp(add, ox, oy, oz).axis(ax, ay, az).vel(speed, seg, 0).sz(width, width).col(r, gg, b, a);
      s.colEnd(r * 0.6, gg * 0.6, b * 0.6, 0);
      s.shape = SH_SPARK;
      s.mode = MODE_BEAM;
      s.life = life;
      s.delay = delay;
      add.commit();
    };
    const glowLine = (width: number, life: number, delay: number) => {
      const s = this.sp(add, ox, oy, oz).axis(ax, ay, az).vel(0, 0, 0).sz(width, width).col(g[0] * 0.45, g[1] * 0.45, g[2] * 0.45, 0.55);
      s.colEnd(g[0] * 0.2, g[1] * 0.2, g[2] * 0.2, 0);
      s.shape = SH_SPARK;
      s.mode = MODE_BEAM;
      s.life = life;
      s.delay = delay;
      add.commit();
    };
    switch (p.tracer) {
      case 'none':
        return;
      case 'streak':
      case 'frost': {
        const t = len / p.tracerSpeed;
        beam(p.tracerWidth * 1.3 * wmul, p.tracerSpeed, p.tracerSeg, t + 0.07, c[0], c[1], c[2], 1);
        glowLine(p.tracerWidth * 1.4 * wmul, 0.14, 0);
        if (p.tracer === 'frost') {
          const nf = this.n(Math.min(12, len / 2));
          for (let i = 0; i < nf; i++) {
            const f = Math.random();
            const s = this.sp(add, ox + ax * f, oy + ay * f, oz + az * f).vel(rnd(-0.2, 0.2), rnd(-0.3, 0.1), rnd(-0.2, 0.2)).sz(0.05, 0.02).col(g[0], g[1], g[2], 0.9);
            s.shape = SH_FLAKE;
            s.spin = rnd(-3, 3);
            s.delay = (f * len) / p.tracerSpeed;
            s.life = rnd(0.3, 0.6);
            add.commit();
          }
        }
        return;
      }
      case 'hot': {
        const t = len / p.tracerSpeed;
        beam(p.tracerWidth * 1.3 * wmul, p.tracerSpeed, p.tracerSeg, t + 0.08, c[0] * 1.2, c[1] * 1.1, c[2], 1);
        beam(p.tracerWidth * 3.6 * wmul, p.tracerSpeed, p.tracerSeg * 1.4, t + 0.1, g[0] * 0.55, g[1] * 0.55, g[2] * 0.55, 0.8);
        glowLine(p.tracerWidth * 2 * wmul, 0.18, 0);
        return;
      }
      case 'pellet': {
        const t = len / 230;
        beam(p.tracerWidth * 1.3 * wmul, 230, p.tracerSeg, t + 0.06, c[0], c[1], c[2], 0.9);
        glowLine(p.tracerWidth * 1.1 * wmul, 0.09, 0);
        return;
      }
      case 'beam': {
        beam(p.tracerWidth * wmul, 0, 0, 0.12, c[0], c[1], c[2], 1);
        beam(p.tracerWidth * 4 * wmul, 0, 0, 0.18, g[0] * 0.5, g[1] * 0.5, g[2] * 0.5, 0.9);
        if (p.tracerLinger > 0) {
          const s = this.sp(add, ox, oy, oz).axis(ax, ay, az).vel(0, 0, 0).sz(p.tracerWidth * 1.5, p.tracerWidth * 6).col(p.smokeTint[0] * 0.25, p.smokeTint[1] * 0.25, p.smokeTint[2] * 0.28, 0.9);
          s.colEnd(0, 0, 0, 0);
          s.shape = SH_SPARK;
          s.mode = MODE_BEAM;
          s.life = p.tracerLinger;
          add.commit();
          const nv = this.n(Math.min(20, len / 1.5));
          for (let i = 0; i < nv; i++) {
            const f = Math.random();
            const st = this.sp(this.alpha, ox + ax * f, oy + ay * f, oz + az * f).vel(rnd(-0.1, 0.1), rnd(0.02, 0.15), rnd(-0.1, 0.1)).sz(0.04, 0.22).col(p.smokeTint[0], p.smokeTint[1], p.smokeTint[2], 0.18);
            st.shape = SH_SMOKE;
            st.drag = 1;
            st.life = p.tracerLinger * rnd(0.8, 1.4);
            st.emissive = 0.6;
            this.alpha.commit();
          }
        }
        return;
      }
      case 'breath': {
        beam(0.03 * wmul, 0, 0, 0.08, 2.4, 1.6, 0.6, 1);
        const nb = this.n(Math.min(36, len / 0.55));
        for (let i = 0; i < nb; i++) {
          const f = (i + Math.random()) / Math.max(1, nb);
          const s = this.sp(add, ox + ax * f, oy + ay * f, oz + az * f).vel(rnd(-0.4, 0.4), rnd(0.2, 0.9), rnd(-0.4, 0.4)).sz(0.06 + 0.04 * f, 0.22 + 0.2 * f).col(2.4, 1.35, 0.4, 0.95).colEnd(1.0, 0.18, 0.04, 0);
          s.shape = SH_FLAME;
          s.drag = 2;
          s.gravity = -1.4;
          s.delay = (f * len) / 90;
          s.life = rnd(0.25, 0.5) + p.tracerLinger * 0.3;
          s.fadeIn = 0.1;
          add.commit();
        }
        const ne = this.n(Math.min(14, len / 1.5));
        for (let i = 0; i < ne; i++) {
          const f = Math.random();
          const s = this.sp(add, ox + ax * f, oy + ay * f, oz + az * f).vel(rnd(-0.6, 0.6), rnd(0.5, 1.6), rnd(-0.6, 0.6)).sz(0.012, 0.006).col(2.4, 1.2, 0.3, 1);
          s.shape = SH_SPARK;
          s.mode = MODE_STREAK;
          s.stretch = 0.05;
          s.gravity = -0.6;
          s.delay = (f * len) / 90;
          s.life = rnd(0.5, 1.0);
          add.commit();
        }
        return;
      }
    }
  }

  impact(p: VfxProfile | null, x: number, y: number, z: number, nx: number, ny: number, nz: number, surface: SurfaceId, dx: number, dy: number, dz: number, scale = 1, decal = true): void {
    this.impacts++;
    let surf = surface;
    if (surf !== SURF_WET && ny > 0.6 && this.wetAt(x, y, z)) surf = SURF_WET;
    const add = this.add;
    const al = this.alpha;
    const sc = scale * (p ? p.impactScale : 1);
    const dot = dx * nx + dy * ny + dz * nz;
    const rx = dx - 2 * dot * nx;
    const ry = dy - 2 * dot * ny;
    const rz = dz - 2 * dot * nz;
    const floor = ny > 0.6 ? y + 0.01 : this.groundBelow(x, y, z);
    let s: ParticleState;
    switch (surf) {
      case SURF_METAL: {
        const ns = this.n(16 * sc);
        for (let i = 0; i < ns; i++) {
          const r = this.randDir(0.7);
          const sp = rnd(3, 9);
          s = this.sp(add, x, y, z).vel((nx * 0.6 + rx * 0.5 + r.x) * sp, (ny * 0.6 + ry * 0.5 + r.y) * sp, (nz * 0.6 + rz * 0.5 + r.z) * sp).sz(0.022, 0.008).col(2.6, 1.8, 0.7, 1).colEnd(1.4, 0.35, 0.05, 0.3);
          s.shape = SH_SPARK;
          s.mode = MODE_STREAK;
          s.stretch = 0.028;
          s.gravity = 9;
          s.drag = 1.2;
          s.life = rnd(0.2, 0.5);
          s.floor = floor;
          add.commit();
        }
        s = this.sp(add, x + nx * 0.03, y + ny * 0.03, z + nz * 0.03).sz(0.35 * sc, 0.25 * sc).col(2.4, 2.0, 1.4, 1);
        s.shape = SH_STAR;
        s.seed = Math.random() * 0.25;
        s.life = 0.09;
        add.commit();
        if (decal) this.decals.add(x, y, z, nx, ny, nz, 0.09 * sc, DECAL_DENT, 0.62, 0.58, 0.52, 0.95, 25);
        break;
      }
      case SURF_WOOD: {
        const nc = this.n(10 * sc);
        for (let i = 0; i < nc; i++) {
          const r = this.randDir(0.8);
          const sp = rnd(1.5, 4);
          const shade = rnd(0.75, 1.15);
          s = this.sp(al, x, y, z).vel((nx + r.x) * sp, (ny + r.y) * sp + 1, (nz + r.z) * sp).sz(rnd(0.03, 0.065), 0.03).col(0.5 * shade, 0.33 * shade, 0.18 * shade, 1).colEnd(0.45 * shade, 0.3 * shade, 0.16 * shade, 1);
          s.shape = i % 3 === 0 ? SH_FUR : SH_CHUNK;
          s.gravity = 9;
          s.drag = 1;
          s.spin = rnd(-14, 14);
          s.life = rnd(0.5, 0.9);
          s.floor = floor;
          al.commit();
        }
        this.dust(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx, ny, nz, 0.62, 0.5, 0.36, 3, sc);
        if (decal) this.decals.add(x, y, z, nx, ny, nz, 0.1 * sc, DECAL_SPLINTER, 0.22, 0.14, 0.08, 0.95, 25);
        break;
      }
      case SURF_WET: {
        const nd = this.n(18 * sc);
        for (let i = 0; i < nd; i++) {
          const a = Math.random() * TAU;
          const sp = rnd(1.5, 3.5);
          s = this.sp(add, x, y + 0.02, z).vel(Math.cos(a) * sp * 0.5, rnd(2.5, 5), Math.sin(a) * sp * 0.5).sz(0.03, 0.014).col(0.8, 0.95, 1.1, 1).colEnd(0.4, 0.5, 0.6, 0);
          s.shape = SH_SPARK;
          s.mode = MODE_STREAK;
          s.stretch = 0.03;
          s.gravity = 11;
          s.life = rnd(0.35, 0.6);
          s.floor = y;
          add.commit();
        }
        for (let k = 0; k < 3; k++) {
          s = this.sp(add, x, y + 0.015, z).axis(0, 1, 0).sz(0.06, rnd(0.7, 1.0) * sc).col(0.6, 0.78, 0.95, 0.9);
          s.shape = SH_RING;
          s.mode = MODE_PLANE;
          s.delay = k * 0.14;
          s.life = 0.8;
          add.commit();
        }
        s = this.sp(al, x, y + 0.08, z).vel(0, 0.6, 0).sz(0.1, 0.45 * sc).col(0.8, 0.85, 0.9, 0.35);
        s.shape = SH_SMOKE;
        s.drag = 3;
        s.life = 0.7;
        s.emissive = 0.4;
        al.commit();
        s = this.sp(add, x, y + 0.2, z).vel(0, 2.6, 0).sz(0.07, 0.04).axis(0, 1, 0).col(0.75, 0.9, 1.1, 0.95);
        s.shape = SH_GOO;
        s.gravity = 9;
        s.life = 0.45;
        s.floor = y;
        add.commit();
        const nk = this.n(8 * sc);
        for (let i = 0; i < nk; i++) {
          const a = (i / Math.max(1, nk)) * TAU + rnd(-0.2, 0.2);
          s = this.sp(add, x + Math.cos(a) * 0.08, y + 0.02, z + Math.sin(a) * 0.08).vel(Math.cos(a) * 1.1, rnd(1.6, 2.4), Math.sin(a) * 1.1).sz(0.045, 0.03).col(0.75, 0.9, 1.1, 0.95).colEnd(0.5, 0.6, 0.75, 0);
          s.shape = SH_GOO;
          s.gravity = 10;
          s.life = rnd(0.3, 0.45);
          s.floor = y;
          add.commit();
        }
        break;
      }
      case SURF_GLASS: {
        const ng = this.n(10 * sc);
        for (let i = 0; i < ng; i++) {
          const r = this.randDir(0.9);
          const sp = rnd(1.5, 4.5);
          s = this.sp(add, x, y, z).vel((nx * 0.7 + r.x) * sp, (ny * 0.7 + r.y) * sp + 0.8, (nz * 0.7 + r.z) * sp).sz(rnd(0.02, 0.05), 0.015).col(0.9, 1.1, 1.3, 0.9).colEnd(0.5, 0.7, 0.9, 0.2);
          s.shape = SH_SHARD;
          s.gravity = 9;
          s.spin = rnd(-20, 20);
          s.life = rnd(0.5, 0.9);
          s.floor = floor;
          add.commit();
        }
        s = this.sp(add, x, y, z).sz(0.26 * sc, 0.12).col(1.6, 1.9, 2.2, 1);
        s.shape = SH_STAR;
        s.life = 0.12;
        add.commit();
        this.dust(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx, ny, nz, 0.72, 0.78, 0.84, 2, sc * 0.7);
        if (decal) this.decals.add(x, y, z, nx, ny, nz, 0.22 * sc, DECAL_CRACK, 0.9, 0.95, 1, 0.8, 25);
        break;
      }
      case SURF_SOFT: {
        this.dust(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx, ny, nz, 0.72, 0.68, 0.6, 2, sc);
        const nf = this.n(5 * sc);
        for (let i = 0; i < nf; i++) {
          const r = this.randDir(1);
          s = this.sp(al, x, y, z).vel((nx + r.x) * 1.5, (ny + r.y) * 1.5 + 0.8, (nz + r.z) * 1.5).sz(0.05, 0.04).col(0.7, 0.64, 0.56, 1).colEnd(0.7, 0.64, 0.56, 0);
          s.shape = SH_FUR;
          s.gravity = 1.4;
          s.drag = 3;
          s.spin = rnd(-6, 6);
          s.life = rnd(0.8, 1.3);
          s.floor = floor;
          al.commit();
        }
        if (decal) this.decals.add(x, y, z, nx, ny, nz, 0.06 * sc, DECAL_HOLE, 0.15, 0.13, 0.12, 0.8, 25);
        break;
      }
      default: {
        this.dust(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx, ny, nz, 0.82, 0.8, 0.76, 4, sc);
        const nc = this.n(9 * sc);
        for (let i = 0; i < nc; i++) {
          const r = this.randDir(0.8);
          const sp = rnd(2, 5);
          const shade = rnd(0.7, 1.1);
          s = this.sp(al, x, y, z).vel((nx + r.x) * sp, (ny + r.y) * sp + 1, (nz + r.z) * sp).sz(rnd(0.025, 0.05), 0.02).col(0.55 * shade, 0.53 * shade, 0.5 * shade, 1).colEnd(0.5 * shade, 0.48 * shade, 0.45 * shade, 1);
          s.shape = SH_CHUNK;
          s.gravity = 9;
          s.spin = rnd(-14, 14);
          s.life = rnd(0.45, 0.8);
          s.floor = floor;
          al.commit();
        }
        const nsp = this.n(5);
        for (let i = 0; i < nsp; i++) {
          const r = this.randDir(0.6);
          s = this.sp(add, x, y, z).vel((nx + r.x) * 5, (ny + r.y) * 5, (nz + r.z) * 5).sz(0.016, 0.007).col(2.2, 1.5, 0.7, 1);
          s.shape = SH_SPARK;
          s.mode = MODE_STREAK;
          s.stretch = 0.02;
          s.gravity = 9;
          s.life = rnd(0.1, 0.2);
          add.commit();
        }
        if (decal) this.decals.add(x, y, z, nx, ny, nz, 0.085 * sc, DECAL_HOLE, 0.2, 0.19, 0.18, 0.95, 25);
        break;
      }
    }
    if (surf !== SURF_WET && surf !== SURF_METAL && surf !== SURF_GLASS) {
      const fc = p ? p.spark : null;
      s = this.sp(add, x + nx * 0.04, y + ny * 0.04, z + nz * 0.04).sz(0.22 * sc, 0.16 * sc);
      if (fc) s.col(fc[0] * 0.8, fc[1] * 0.8, fc[2] * 0.8, 1);
      else s.col(1.8, 1.4, 0.9, 1);
      s.shape = SH_STAR;
      s.seed = Math.random() * 0.25;
      s.life = 0.07;
      add.commit();
    }
    if (p && p.element !== 'none') this.elementBurst(p, x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx, ny, nz, 0.8 * sc, floor);
    if (p && decal && p.element !== 'none' && surf !== SURF_WET && Math.random() < 0.6) {
      const d = p.decal;
      if (d === DECAL_SCORCH || d === DECAL_FROST || d === DECAL_GOO) this.decals.add(x, y, z, nx, ny, nz, 0.2 * sc, d, p.decalTint[0] * 0.5, p.decalTint[1] * 0.5, p.decalTint[2] * 0.5, 0.75, 18);
    }
    if (p?.shockwave) this.shockRing(p, x + nx * 0.04, y + ny * 0.04, z + nz * 0.04, nx, ny, nz, 1.3 * sc);
  }

  private dust(x: number, y: number, z: number, nx: number, ny: number, nz: number, r: number, g: number, b: number, count: number, sc: number): void {
    const nd = this.n(count * sc);
    for (let i = 0; i < nd; i++) {
      const s = this.sp(this.alpha, x, y, z)
        .vel(nx * rnd(0.4, 1.2) + rnd(-0.3, 0.3), ny * rnd(0.4, 1.2) + rnd(0, 0.4), nz * rnd(0.4, 1.2) + rnd(-0.3, 0.3))
        .sz(0.08 * sc, rnd(0.4, 0.65) * sc)
        .col(r, g, b, 0.7);
      s.shape = SH_SMOKE;
      s.drag = 2.5;
      s.gravity = -0.15;
      s.life = rnd(0.7, 1.3);
      this.alpha.commit();
    }
  }

  private shockRing(p: VfxProfile, x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number): void {
    const g = p.glow;
    let s = this.sp(this.add, x, y, z).axis(nx, ny, nz).sz(0.1, size).col(g[0] * 1.4, g[1] * 1.4, g[2] * 1.4, 1);
    s.shape = SH_RING;
    s.mode = MODE_PLANE;
    s.life = 0.35;
    this.add.commit();
    s = this.sp(this.add, x, y, z).axis(nx, ny, nz).sz(0.05, size * 0.65).col(p.core[0], p.core[1], p.core[2], 0.8);
    s.shape = SH_RING;
    s.mode = MODE_PLANE;
    s.life = 0.25;
    s.delay = 0.05;
    this.add.commit();
  }

  private elementBurst(p: VfxProfile, x: number, y: number, z: number, nx: number, ny: number, nz: number, sc: number, floor: number): void {
    const add = this.add;
    const al = this.alpha;
    const c = p.core;
    const g = p.glow;
    let s: ParticleState;
    switch (p.element) {
      case 'fire':
      case 'rust': {
        const nf = this.n((p.element === 'fire' ? 4 : 2) * sc);
        for (let i = 0; i < nf; i++) {
          s = this.sp(add, x, y, z).vel(nx * 0.8 + rnd(-0.4, 0.4), ny * 0.8 + rnd(0.2, 0.8), nz * 0.8 + rnd(-0.4, 0.4)).sz(0.08 * sc, 0.25 * sc).col(2.3, 1.2, 0.35, 0.9).colEnd(0.9, 0.18, 0.03, 0);
          s.shape = SH_FLAME;
          s.drag = 2;
          s.gravity = -1.5;
          s.life = rnd(0.25, 0.45);
          add.commit();
        }
        const ne = this.n(6 * sc);
        for (let i = 0; i < ne; i++) {
          const r = this.randDir(1);
          s = this.sp(add, x, y, z).vel(nx * 2 + r.x * 1.5, ny * 2 + r.y * 1.5 + 1, nz * 2 + r.z * 1.5).sz(0.012, 0.006).col(c[0], c[1], c[2], 1);
          s.shape = SH_SPARK;
          s.mode = MODE_STREAK;
          s.stretch = 0.03;
          s.gravity = p.element === 'fire' ? -0.4 : 6;
          s.drag = 1;
          s.life = rnd(0.5, 1);
          add.commit();
        }
        break;
      }
      case 'frost': {
        const nf = this.n(6 * sc);
        for (let i = 0; i < nf; i++) {
          const r = this.randDir(0.9);
          s = this.sp(add, x, y, z).vel((nx + r.x) * 2.5, (ny + r.y) * 2.5 + 0.8, (nz + r.z) * 2.5).sz(rnd(0.03, 0.06), 0.02).col(c[0], c[1], c[2], 1).colEnd(g[0], g[1], g[2], 0.2);
          s.shape = SH_SHARD;
          s.gravity = 7;
          s.spin = rnd(-16, 16);
          s.life = rnd(0.4, 0.7);
          s.floor = floor;
          add.commit();
        }
        s = this.sp(add, x, y, z).sz(0.1 * sc, 0.35 * sc).col(c[0], c[1], c[2], 0.9);
        s.shape = SH_FLAKE;
        s.spin = 3;
        s.life = 0.3;
        add.commit();
        s = this.sp(al, x, y, z).vel(nx * 0.4, 0.2, nz * 0.4).sz(0.1, 0.5 * sc).col(0.85, 0.93, 1, 0.4);
        s.shape = SH_SMOKE;
        s.drag = 2;
        s.life = 0.9;
        s.emissive = 0.8;
        al.commit();
        break;
      }
      case 'ecto':
      case 'plague': {
        const ng = this.n(5 * sc);
        for (let i = 0; i < ng; i++) {
          const r = this.randDir(1);
          s = this.sp(al, x, y, z).vel((nx + r.x) * 2, (ny + r.y) * 2 + 1, (nz + r.z) * 2).sz(rnd(0.03, 0.06), 0.03).col(g[0] * 0.9, g[1] * 0.75, g[2] * 0.8, 1).colEnd(g[0] * 0.6, g[1] * 0.5, g[2] * 0.5, 0.6);
          s.shape = p.element === 'plague' ? SH_BUBBLE : SH_GOO;
          s.gravity = p.element === 'plague' ? -0.5 : 8;
          s.drag = p.element === 'plague' ? 2 : 0.5;
          s.life = rnd(0.5, 0.9);
          s.floor = floor;
          s.emissive = 1;
          al.commit();
        }
        s = this.sp(add, x, y, z).vel(0, 0.5, 0).sz(0.15 * sc, 0.45 * sc).col(g[0] * 0.7, g[1] * 0.7, g[2] * 0.7, 0.8);
        s.shape = SH_SMOKE;
        s.drag = 2;
        s.life = 0.6;
        add.commit();
        break;
      }
      case 'holy':
      case 'bone':
      case 'swamp': {
        s = this.sp(add, x, y, z).sz(0.2 * sc, 0.32 * sc).col(c[0], c[1], c[2], 0.9);
        s.shape = SH_STAR;
        s.seed = Math.random() * 0.25;
        s.life = 0.12;
        add.commit();
        const ng = this.n(5 * sc);
        for (let i = 0; i < ng; i++) {
          const r = this.randDir(1);
          s = this.sp(add, x, y, z).vel((nx + r.x) * 1.4, (ny + r.y) * 1.4 + 0.6, (nz + r.z) * 1.4).sz(0.03, 0.01).col(c[0], c[1], c[2], 1);
          s.shape = SH_GLOW;
          s.drag = 2;
          s.gravity = p.element === 'holy' ? -0.6 : 2;
          s.life = rnd(0.4, 0.8);
          add.commit();
        }
        if (p.element === 'swamp') this.dust(x, y, z, nx, ny, nz, 0.5, 0.55, 0.42, 3, sc * 1.4);
        break;
      }
      case 'plasma':
      case 'shock': {
        const nb = this.n(4 * sc);
        for (let i = 0; i < nb; i++) {
          const r = this.randDir(1);
          s = this.sp(add, x, y, z).vel(r.x * 0.5, r.y * 0.5, r.z * 0.5).sz(0.03, 0.02).col(c[0], c[1], c[2], 1);
          s.shape = SH_BOLT;
          s.mode = MODE_BILLBOARD;
          s.size0 = rnd(0.15, 0.3) * sc;
          s.size1 = s.size0 * 0.6;
          s.life = rnd(0.06, 0.14);
          add.commit();
        }
        s = this.sp(add, x, y, z).axis(nx, ny, nz).sz(0.05, 0.35 * sc).col(g[0] * 1.5, g[1] * 1.5, g[2] * 1.5, 0.9);
        s.shape = SH_RING;
        s.mode = MODE_PLANE;
        s.life = 0.18;
        add.commit();
        break;
      }
      default:
        break;
    }
  }

  hitZombie(p: VfxProfile | null, x: number, y: number, z: number, dx: number, dy: number, dz: number, head: boolean, killed: boolean, local: boolean): void {
    this.impacts++;
    const add = this.add;
    const al = this.alpha;
    const floor = this.groundBelow(x, y, z);
    const k = head ? 1.5 : 1;
    const ng = this.n(10 * k);
    let s: ParticleState;
    for (let i = 0; i < ng; i++) {
      const r = this.randDir(1);
      const sp = rnd(1.2, 3);
      const tone = rnd(0.8, 1.2);
      s = this.sp(al, x, y, z).vel((-dx * 0.6 + r.x) * sp, (r.y * 0.6 + 0.7) * sp, (-dz * 0.6 + r.z) * sp).sz(rnd(0.035, 0.07), 0.03).col(0.32 * tone, 1.05 * tone, 0.28 * tone, 1).colEnd(0.2, 0.7, 0.18, 0.7);
      s.shape = SH_GOO;
      s.gravity = 9;
      s.drag = 0.6;
      s.life = rnd(0.6, 1.0);
      s.floor = floor;
      s.emissive = 1;
      al.commit();
    }
    s = this.sp(add, x, y, z).vel(0, 0.3, 0).sz(0.15, 0.45 * k).col(0.25, 0.9, 0.3, 0.8);
    s.shape = SH_SMOKE;
    s.drag = 2;
    s.life = 0.5;
    add.commit();
    if (head) {
      s = this.sp(add, x, y, z).sz(0.08, 0.6).col(0.6, 2.0, 0.5, 1);
      s.shape = SH_RING;
      s.life = 0.2;
      add.commit();
      s = this.sp(add, x, y, z).sz(0.3, 0.2).col(1.4, 2.4, 1.2, 1);
      s.shape = SH_STAR;
      s.life = 0.07;
      add.commit();
    }
    if (p && p.element !== 'none') this.elementBurst(p, x, y, z, -dx, -dy, -dz, 0.6, floor);
    if (killed) this.zombieKill(x, y, z, floor);
    else if (floor > -1e4 && Math.random() < 0.35) this.decals.add(x + rnd(-0.3, 0.3), floor - 0.01, z + rnd(-0.3, 0.3), 0, 1, 0, rnd(0.25, 0.45), DECAL_GOO, 0.2, 0.75, 0.2, 0.85, 14);
    const detail: VfxHitDetail = { target: 'zombie', zone: head ? 'head' : 'body', killed, local, color: '#58e25a', element: p?.element ?? 'none' };
    this.emit('hit', detail);
    if (killed) this.emit('kill', detail);
  }

  private zombieKill(x: number, y: number, z: number, floor: number): void {
    const add = this.add;
    const al = this.alpha;
    let s: ParticleState;
    const ng = this.n(20);
    for (let i = 0; i < ng; i++) {
      const r = this.randDir(1);
      const sp = rnd(2, 4.5);
      s = this.sp(al, x, y, z).vel(r.x * sp, Math.abs(r.y) * sp + 1.5, r.z * sp).sz(rnd(0.05, 0.1), 0.04).col(0.3, 1.1, 0.3, 1).colEnd(0.2, 0.7, 0.2, 0.7);
      s.shape = SH_GOO;
      s.gravity = 9;
      s.life = rnd(0.8, 1.3);
      s.floor = floor;
      s.emissive = 1;
      al.commit();
    }
    for (let i = 0; i < 3; i++) {
      s = this.sp(add, x + rnd(-0.2, 0.2), y + rnd(0, 0.3), z + rnd(-0.2, 0.2)).vel(rnd(-0.2, 0.2), rnd(0.8, 1.4), rnd(-0.2, 0.2)).sz(0.3, 0.7).col(0.3, 1.2, 0.4, 0.75).colEnd(0.1, 0.5, 0.2, 0);
      s.shape = SH_SMOKE;
      s.drag = 1;
      s.gravity = -0.8;
      s.delay = i * 0.08;
      s.life = rnd(1.2, 1.8);
      s.fadeIn = 0.15;
      add.commit();
    }
    const nconf = this.n(9);
    for (let i = 0; i < nconf; i++) {
      const a = Math.random() * TAU;
      const sp = rnd(1.5, 3);
      const bone = i % 3 !== 2;
      s = this.sp(al, x, y + 0.2, z).vel(Math.cos(a) * sp, rnd(3, 5), Math.sin(a) * sp).sz(bone ? rnd(0.08, 0.11) : rnd(0.06, 0.08), bone ? 0.09 : 0.07);
      if (bone) s.col(0.97, 0.94, 0.86, 1).colEnd(0.97, 0.94, 0.86, 1);
      else s.col(0.82, 0.55, 0.28, 1).colEnd(0.82, 0.55, 0.28, 1);
      s.shape = bone ? SH_BONE : SH_BISCUIT;
      s.gravity = 8;
      s.spin = rnd(-10, 10);
      s.life = rnd(1.5, 2.1);
      s.floor = floor + 0.02;
      s.emissive = 0.55;
      al.commit();
    }
    if (floor > -1e4) {
      s = this.sp(add, x, floor + 0.03, z).axis(0, 1, 0).sz(0.2, 1.6).col(0.4, 1.6, 0.4, 1);
      s.shape = SH_RING;
      s.mode = MODE_PLANE;
      s.life = 0.45;
      add.commit();
      this.decals.add(x, floor, z, 0, 1, 0, rnd(0.6, 0.85), DECAL_GOO, 0.2, 0.8, 0.22, 0.9, 16);
    }
  }

  hitPlayer(p: VfxProfile | null, x: number, y: number, z: number, dx: number, dy: number, dz: number, head: boolean, killed: boolean, local: boolean): void {
    this.impacts++;
    const al = this.alpha;
    const add = this.add;
    const floor = this.groundBelow(x, y, z);
    const nf = this.n(head ? 14 : 10);
    let s: ParticleState;
    for (let i = 0; i < nf; i++) {
      const r = this.randDir(1);
      const cream = Math.random() < 0.4;
      s = this.sp(al, x, y, z).vel((-dx * 0.5 + r.x) * 1.8, (r.y * 0.5 + 0.6) * 1.8, (-dz * 0.5 + r.z) * 1.8).sz(rnd(0.08, 0.14), 0.09);
      if (cream) s.col(1, 0.94, 0.84, 1).colEnd(1, 0.94, 0.84, 0);
      else s.col(0.95, 0.58, 0.26, 1).colEnd(0.95, 0.58, 0.26, 0);
      s.shape = SH_FUR;
      s.gravity = 1.6;
      s.drag = 2.6;
      s.spin = rnd(-6, 6);
      s.life = rnd(0.8, 1.3);
      s.floor = floor;
      s.emissive = 0.6;
      al.commit();
    }
    s = this.sp(add, x, y, z).sz(0.16, head ? 0.6 : 0.45).col(1.6, 0.7, 0.5, 0.9);
    s.shape = head ? SH_STAR : SH_GLOW;
    s.life = 0.1;
    add.commit();
    if (p && p.element !== 'none') this.elementBurst(p, x, y, z, -dx, -dy, -dz, 0.6, floor);
    if (killed) this.furPuff(x, y, z, floor);
    const detail: VfxHitDetail = { target: 'player', zone: head ? 'head' : 'body', killed, local, color: '#ffb347', element: p?.element ?? 'none' };
    this.emit('hit', detail);
    if (killed) this.emit('kill', detail);
  }

  private furPuff(x: number, y: number, z: number, floor: number): void {
    const al = this.alpha;
    let s: ParticleState;
    const nf = this.n(26);
    for (let i = 0; i < nf; i++) {
      const r = this.randDir(1);
      const cream = Math.random() < 0.45;
      s = this.sp(al, x, y, z).vel(r.x * 3, Math.abs(r.y) * 3 + 0.8, r.z * 3).sz(rnd(0.07, 0.12), 0.08);
      if (cream) s.col(1, 0.95, 0.86, 1).colEnd(1, 0.95, 0.86, 0);
      else s.col(0.96, 0.6, 0.27, 1).colEnd(0.96, 0.6, 0.27, 0);
      s.shape = SH_FUR;
      s.gravity = 1.2;
      s.drag = 2.2;
      s.spin = rnd(-8, 8);
      s.life = rnd(1.2, 2);
      s.floor = floor;
      s.emissive = 0.4;
      al.commit();
    }
    for (let i = 0; i < 4; i++) {
      s = this.sp(al, x + rnd(-0.2, 0.2), y + rnd(-0.1, 0.2), z + rnd(-0.2, 0.2)).vel(rnd(-0.5, 0.5), rnd(0.2, 0.6), rnd(-0.5, 0.5)).sz(0.2, 0.85).col(1, 0.93, 0.8, 0.6);
      s.shape = SH_SMOKE;
      s.drag = 2;
      s.life = rnd(0.8, 1.2);
      s.emissive = 0.5;
      al.commit();
    }
    const np = this.n(5);
    for (let i = 0; i < np; i++) {
      const a = Math.random() * TAU;
      s = this.sp(al, x, y + 0.2, z).vel(Math.cos(a) * 1.8, rnd(2.5, 4), Math.sin(a) * 1.8).sz(0.08, 0.08).col(0.35, 0.2, 0.12, 1).colEnd(0.35, 0.2, 0.12, 1);
      s.shape = SH_PAW;
      s.gravity = 8;
      s.spin = rnd(-8, 8);
      s.life = rnd(1.4, 1.9);
      s.floor = floor + 0.02;
      s.emissive = 0.5;
      al.commit();
    }
    if (floor > -1e4) this.decals.add(x, floor, z, 0, 1, 0, 0.35, DECAL_PAW, 0.3, 0.18, 0.1, 0.85, 18);
  }

  explode(p: VfxProfile | null, x: number, y: number, z: number, radius: number): void {
    this.impacts++;
    const add = this.add;
    const al = this.alpha;
    const rad = Math.max(1, radius);
    const blast = p?.blast ?? 'fire';
    const c: Rgb = p ? p.core : [2.4, 1.5, 0.6];
    const g: Rgb = p ? p.glow : [1.4, 0.5, 0.1];
    const floor = this.groundBelow(x, y + 0.3, z);
    let s: ParticleState;
    s = this.sp(add, x, y, z).sz(rad * 0.8, rad * 1.4).col(Math.min(2.2, c[0]), Math.min(2.0, c[1]), Math.min(1.8, c[2]), 1);
    s.shape = SH_STAR;
    s.life = 0.1;
    s.seed = Math.random() * 0.25;
    add.commit();
    s = this.sp(add, x, y, z).sz(rad * 1.2, rad * 2.2).col(g[0], g[1], g[2], 0.9);
    s.shape = SH_GLOW;
    s.life = 0.2;
    add.commit();
    const nb = this.n(14);
    for (let i = 0; i < nb; i++) {
      const r = this.randDir(rad * rnd(1.2, 3.2));
      s = this.sp(add, x, y, z).vel(r.x, Math.abs(r.y) * 0.8 + 0.6, r.z).sz(rad * 0.2, rad * rnd(0.6, 0.95));
      if (blast === 'frost') {
        s.col(0.6, 0.9, 1.3, 0.6).colEnd(0.15, 0.3, 0.6, 0);
        s.shape = SH_SMOKE;
      } else if (blast === 'ecto' || blast === 'plague') {
        s.col(g[0] * 1.4, g[1] * 1.4, g[2] * 1.4, 0.9).colEnd(g[0] * 0.3, g[1] * 0.4, g[2] * 0.3, 0);
        s.shape = SH_SMOKE;
      } else if (blast === 'shock' || blast === 'holy') {
        s.col(c[0], c[1], c[2], 0.9).colEnd(g[0] * 0.5, g[1] * 0.5, g[2] * 0.5, 0);
        s.shape = SH_GLOW;
      } else {
        s.col(2.4, 1.35, 0.4, 1).colEnd(0.9, 0.15, 0.03, 0);
        s.shape = SH_FLAME;
      }
      s.drag = 4;
      s.gravity = -2;
      s.life = rnd(0.4, 0.75);
      add.commit();
    }
    const smokeDark = blast === 'frost' ? 0.62 : blast === 'holy' ? 0.6 : 0.24;
    const nsm = this.n(10);
    for (let i = 0; i < nsm; i++) {
      const r = this.randDir(rad * 0.6);
      s = this.sp(al, x + r.x * 0.4, y + 0.1, z + r.z * 0.4)
        .vel(r.x, rnd(1, 2.6), r.z)
        .sz(rad * 0.3, rad * rnd(1.1, 1.7))
        .col(smokeDark * (blast === 'frost' ? 0.68 : 1), smokeDark * (blast === 'frost' ? 0.9 : 0.97), smokeDark * (blast === 'frost' ? 1.3 : 0.94), blast === 'frost' ? 0.42 : 0.6)
        .colEnd(smokeDark * 0.8, smokeDark * 0.8, smokeDark * (blast === 'frost' ? 1 : 0.8), 0);
      s.shape = SH_SMOKE;
      s.emissive = blast === 'frost' ? 0.85 : 0;
      s.drag = 1.1;
      s.gravity = -0.5;
      s.delay = rnd(0.05, 0.25);
      s.life = rnd(1.8, 3);
      s.fadeIn = 0.08;
      al.commit();
    }
    const nd = this.n(14);
    for (let i = 0; i < nd; i++) {
      const r = this.randDir(rnd(4, 9));
      if (blast === 'frost') {
        s = this.sp(add, x, y, z).vel(r.x, Math.abs(r.y) + 2, r.z).sz(rnd(0.05, 0.1), 0.03).col(1.5, 2.0, 2.5, 1).colEnd(0.4, 0.7, 1.2, 0.2);
        s.shape = SH_SHARD;
        s.gravity = 9;
        s.spin = rnd(-18, 18);
        s.life = rnd(0.6, 1.1);
        s.floor = floor;
        add.commit();
      } else if (blast === 'ecto' || blast === 'plague') {
        s = this.sp(al, x, y, z).vel(r.x * 0.6, Math.abs(r.y) * 0.6 + 2, r.z * 0.6).sz(rnd(0.05, 0.1), 0.04).col(g[0] * 0.9, g[1] * 0.8, g[2] * 0.8, 1).colEnd(g[0] * 0.5, g[1] * 0.5, g[2] * 0.5, 0.6);
        s.shape = blast === 'plague' ? SH_BUBBLE : SH_GOO;
        s.gravity = 9;
        s.life = rnd(0.8, 1.3);
        s.floor = floor;
        s.emissive = 1;
        al.commit();
      } else {
        const sh = rnd(0.5, 0.9);
        s = this.sp(al, x, y, z).vel(r.x, Math.abs(r.y) + 2, r.z).sz(rnd(0.04, 0.09), 0.04).col(0.3 * sh, 0.26 * sh, 0.22 * sh, 1).colEnd(0.25 * sh, 0.22 * sh, 0.2 * sh, 1);
        s.shape = SH_CHUNK;
        s.gravity = 11;
        s.spin = rnd(-20, 20);
        s.life = rnd(0.7, 1.2);
        s.floor = floor;
        al.commit();
      }
    }
    const nsp = this.n(16);
    for (let i = 0; i < nsp; i++) {
      const r = this.randDir(rnd(6, 13));
      s = this.sp(add, x, y, z).vel(r.x, r.y + 2, r.z).sz(0.02, 0.008).col(c[0], c[1], c[2], 1).colEnd(g[0], g[1], g[2], 0);
      s.shape = blast === 'shock' ? SH_BOLT : SH_SPARK;
      s.mode = MODE_STREAK;
      s.stretch = 0.03;
      s.gravity = 8;
      s.drag = 1.5;
      s.life = rnd(0.3, 0.7);
      s.floor = floor;
      add.commit();
    }
    const ry = floor > -1e4 && y - floor < rad * 1.5 ? floor + 0.04 : y;
    s = this.sp(add, x, ry, z).axis(0, 1, 0).sz(0.2, rad * 2.6).col(g[0] * 1.3, g[1] * 1.3, g[2] * 1.3, 1);
    s.shape = SH_RING;
    s.mode = MODE_PLANE;
    s.life = 0.5;
    add.commit();
    s = this.sp(add, x, y, z).sz(0.2, rad * 1.8).col(c[0] * 0.6, c[1] * 0.6, c[2] * 0.6, 0.8);
    s.shape = SH_RING;
    s.life = 0.22;
    add.commit();
    if (blast === 'frost') {
      s = this.sp(add, x, y, z).sz(rad * 0.4, rad * 1.3).col(1.6, 2.1, 2.6, 0.9);
      s.shape = SH_FLAKE;
      s.spin = 1.5;
      s.life = 0.5;
      add.commit();
    }
    this.lightPop(x, y + 0.5, z, p?.light ?? [1, 0.6, 0.25], 26 * (p?.lightPower ?? 1), 0.32, true);
    this.shake(0.45, x, y, z);
    if (floor > -1e4 && y - floor < rad * 1.6) {
      const dk = blast === 'frost' ? DECAL_FROST : blast === 'ecto' || blast === 'plague' ? DECAL_GOO : DECAL_SCORCH;
      const tint: Rgb = dk === DECAL_SCORCH ? [0.08, 0.07, 0.06] : [g[0] * 0.5, g[1] * 0.5, g[2] * 0.5];
      this.decals.add(x, floor, z, 0, 1, 0, rad * 0.9, dk, tint[0], tint[1], tint[2], 0.9, 22);
    }
    const detail: VfxHitDetail = { target: 'world', zone: 'body', killed: false, local: false, color: p ? profileHex(p) : '#ff9a3c', element: p?.element ?? 'fire' };
    this.emit('explosion', detail);
  }

  projectileImpact(p: VfxProfile, x: number, y: number, z: number, vx: number, vy: number, vz: number, splash: number, reach = 1.2, back = 0.5): void {
    const sp = Math.hypot(vx, vy, vz) || 1;
    const dx = vx / sp;
    const dy = vy / sp;
    const dz = vz / sp;
    let nx = -dx;
    let ny = -dy;
    let nz = -dz;
    let surf: SurfaceId = SURF_STONE;
    let hx = x;
    let hy = y;
    let hz = z;
    const b = Math.max(0.5, back);
    if (this.world && this.world.raycastHit(x - dx * b, y - dy * b, z - dz * b, dx, dy, dz, reach + b, this.hit)) {
      nx = this.hit.nx;
      ny = this.hit.ny;
      nz = this.hit.nz;
      surf = this.hit.surface;
      hx = this.hit.x;
      hy = this.hit.y;
      hz = this.hit.z;
    }
    if (splash > 0) this.explode(p, hx + nx * 0.1, hy + ny * 0.1, hz + nz * 0.1, splash);
    else this.impact(p, hx, hy, hz, nx, ny, nz, surf, dx, dy, dz, 1.2, true);
  }

  projectile(i: number, p: VfxProfile, x: number, y: number, z: number, vx: number, vy: number, vz: number, dt: number, seed: number): void {
    if (i >= this.sprites.capacity) return;
    const sp = Math.hypot(vx, vy, vz) || 1;
    const dx = vx / sp;
    const dy = vy / sp;
    const dz = vz / sp;
    const c = p.core;
    const shape = p.projectile === 'shard' ? SP_SHARD : p.projectile === 'bolt' ? SP_BOLT : p.projectile === 'flare' ? SP_FLARE : p.projectile === 'skull' ? SP_SKULL : SP_ORB;
    const stretch = shape === SP_BOLT ? 2.5 : shape === SP_SHARD ? 1.2 : 0.4;
    this.sprites.set(i, x, y, z, dx, dy, dz, c[0] * 0.8, c[1] * 0.8, c[2] * 0.8, p.projSize, shape, stretch, seed);
    if (dt <= 0) return;
    const g = p.glow;
    const add = this.add;
    const al = this.alpha;
    const px = x - vx * dt;
    const py = y - vy * dt;
    const pz = z - vz * dt;
    let s = this.sp(add, px, py, pz).axis(vx * dt, vy * dt, vz * dt).vel(0, 0, 0).sz(p.projSize * 0.35, p.projSize * 0.1).col(g[0], g[1], g[2], 0.8);
    s.colEnd(g[0] * 0.3, g[1] * 0.3, g[2] * 0.3, 0);
    s.shape = SH_SPARK;
    s.mode = MODE_BEAM;
    s.life = 0.3;
    add.commit();
    const ne = this.n(p.trailRate * dt);
    for (let k = 0; k < ne; k++) {
      const f = Math.random();
      const ex = px + vx * dt * f;
      const ey = py + vy * dt * f;
      const ez = pz + vz * dt * f;
      switch (p.trail) {
        case 'fire':
          s = this.sp(add, ex, ey, ez).vel(rnd(-0.3, 0.3), rnd(0.2, 0.7), rnd(-0.3, 0.3)).sz(p.projSize * 0.5, p.projSize * 1.2).col(2.3, 1.25, 0.35, 0.9).colEnd(0.8, 0.15, 0.03, 0);
          s.shape = SH_FLAME;
          s.gravity = -1;
          s.drag = 2;
          s.life = rnd(0.25, 0.45);
          add.commit();
          break;
        case 'frost':
          s = this.sp(add, ex, ey, ez).vel(rnd(-0.3, 0.3), rnd(-0.4, 0.1), rnd(-0.3, 0.3)).sz(p.projSize * 0.35, p.projSize * 0.1).col(c[0], c[1], c[2], 0.9);
          s.shape = Math.random() < 0.5 ? SH_FLAKE : SH_SHARD;
          s.spin = rnd(-5, 5);
          s.gravity = 1.5;
          s.life = rnd(0.4, 0.7);
          add.commit();
          break;
        case 'ecto':
        case 'plague':
          s = this.sp(add, ex, ey, ez).vel(rnd(-0.2, 0.2), rnd(0.1, 0.5), rnd(-0.2, 0.2)).sz(p.projSize * 0.6, p.projSize * 1.4).col(g[0] * 0.9, g[1] * 0.9, g[2] * 0.9, 0.6).colEnd(g[0] * 0.2, g[1] * 0.3, g[2] * 0.2, 0);
          s.shape = SH_SMOKE;
          s.drag = 1.5;
          s.gravity = -0.4;
          s.life = rnd(0.5, 0.8);
          add.commit();
          if (Math.random() < 0.3) {
            s = this.sp(al, ex, ey, ez).vel(0, -0.2, 0).sz(0.04, 0.03).col(g[0] * 0.8, g[1] * 0.7, g[2] * 0.7, 1).colEnd(g[0] * 0.5, g[1] * 0.5, g[2] * 0.5, 0.5);
            s.shape = p.trail === 'plague' ? SH_BUBBLE : SH_GOO;
            s.gravity = p.trail === 'plague' ? -0.4 : 6;
            s.life = 0.6;
            s.emissive = 1;
            al.commit();
          }
          break;
        case 'smoke':
          s = this.sp(al, ex, ey, ez).vel(rnd(-0.2, 0.2), rnd(0.1, 0.4), rnd(-0.2, 0.2)).sz(p.projSize * 0.5, p.projSize * 2.4).col(p.smokeTint[0], p.smokeTint[1], p.smokeTint[2], 0.45);
          s.shape = SH_SMOKE;
          s.drag = 1.5;
          s.gravity = -0.3;
          s.life = rnd(0.8, 1.4);
          al.commit();
          break;
        case 'rust':
          s = this.sp(add, ex, ey, ez).vel(rnd(-1, 1), rnd(-0.5, 1), rnd(-1, 1)).sz(0.012, 0.006).col(2.2, 1.1, 0.35, 1);
          s.shape = SH_SPARK;
          s.mode = MODE_STREAK;
          s.stretch = 0.03;
          s.gravity = 6;
          s.life = rnd(0.2, 0.4);
          add.commit();
          break;
        case 'sparkle':
          s = this.sp(add, ex, ey, ez).vel(rnd(-0.3, 0.3), rnd(-0.3, 0.3), rnd(-0.3, 0.3)).sz(p.projSize * 0.25, 0.005).col(c[0], c[1], c[2], 1);
          s.shape = Math.random() < 0.3 ? SH_STAR : SH_GLOW;
          s.life = rnd(0.25, 0.5);
          add.commit();
          break;
        default:
          break;
      }
    }
  }

  finishProjectiles(n: number): void {
    this.sprites.finish(n, this.time);
  }

  get maxProjectiles(): number {
    return this.sprites.capacity;
  }

  step(dt: number): void {
    this.skip += Math.max(0, Math.min(1, dt));
  }

  update(dt: number, camera: Camera): void {
    dt = dt * this.timeScale + this.skip;
    this.skip = 0;
    this.time += dt;
    camera.getWorldPosition(this.camPos);
    this.add.update(dt);
    this.alpha.update(dt);
    this.decals.update(dt);
    this.motes?.update(dt, camera);
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i]!;
      const left = this.lightLife[i]!;
      if (left <= 0) {
        if (l.intensity !== 0) l.intensity = 0;
        continue;
      }
      const nl = Math.max(0, left - dt);
      this.lightLife[i] = nl;
      const f = nl / this.lightDur[i]!;
      l.intensity = this.lightPow[i]! * f * f;
    }
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    if (this.vmAdd && this.vmAlpha) {
      if (this.heat > 0.25 && this.heatProfile && !this.opts.reduceEffects) {
        const ne = this.n(this.heat * 26 * dt);
        const m = this.vmMuzzle;
        for (let i = 0; i < ne; i++) {
          const s = this.sp(this.vmAlpha, m.x + rnd(-0.01, 0.01), m.y + 0.01, m.z + rnd(0, 0.15)).vel(rnd(-0.03, 0.03), rnd(0.12, 0.3), rnd(-0.05, 0.05)).sz(0.015, rnd(0.06, 0.11)).col(0.75, 0.72, 0.7, 0.1 + 0.08 * Math.min(1, this.heat));
          s.shape = SH_SMOKE;
          s.drag = 1.5;
          s.gravity = -0.2;
          s.life = rnd(0.6, 1);
          s.emissive = 1;
          this.vmAlpha.commit();
          const h = this.heatProfile.glow;
          const s2 = this.sp(this.vmAdd, m.x + rnd(-0.015, 0.015), m.y + rnd(-0.01, 0.01), m.z + rnd(0, 0.12)).vel(0, rnd(0.04, 0.12), 0).sz(0.02, 0.05).col(h[0] * 0.2, h[1] * 0.14, h[2] * 0.12, 0.6 * Math.min(1, this.heat));
          s2.shape = SH_SMOKE;
          s2.life = rnd(0.3, 0.5);
          this.vmAdd.commit();
        }
      }
      this.heat = Math.max(0, this.heat - dt * 0.45);
      this.vmAdd.update(dt);
      this.vmAlpha.update(dt);
    }
  }

  stats(): { additive: number; alpha: number; decals: number; lights: number; spawned: number; quality: string; reduceEffects: boolean; reducedMotion: boolean; budget: VfxBudget; lit: number; impacts: number } {
    return {
      additive: this.add.live(),
      alpha: this.alpha.live(),
      decals: this.decals.live(),
      lights: this.lights.length,
      spawned: this.add.spawned + this.alpha.spawned,
      quality: this.opts.quality,
      reduceEffects: this.opts.reduceEffects,
      reducedMotion: this.opts.reducedMotion,
      budget: this.budget,
      lit: this.litLevel,
      impacts: this.impacts,
    };
  }

  dispose(): void {
    this.add.dispose();
    this.alpha.dispose();
    this.decals.dispose();
    this.sprites.dispose();
    this.motes?.dispose();
    this.vmAdd?.dispose();
    this.vmAlpha?.dispose();
    for (const l of this.lights) {
      l.removeFromParent();
      l.dispose();
    }
    this.lights.length = 0;
  }
}

export { SURF_FLESH, SURF_FUR, SURF_GLASS, SURF_METAL, SURF_SOFT, SURF_STONE, SURF_WET, SURF_WOOD };
