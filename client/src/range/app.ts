import { Box3, NoToneMapping, PerspectiveCamera, SRGBColorSpace, Scene, Vector3, WebGLRenderer, type Object3D } from 'three';
import {
  AIM_BODY_Y,
  HIT_ZONE_HEAD,
  MAX_HP,
  SIM_DT,
  ZOMBIE_TIERS,
  burstDpsAt,
  effectiveSpreadDeg,
  eyeHeight,
  fireIntervalMs,
  headCenterY,
  ttkAt,
  weaponHandling,
  weaponMetrics,
  yawPitchToDir,
  type V3,
  type WeaponHandling,
  type WeaponStats,
} from '@oh/shared';
import { newMoveState, stepMove, type InputFrame } from '../game/controller.ts';
import { Vfx } from '../vfx/vfx.ts';
import type { VfxProfile } from '../vfx/profile.ts';
import { newRayHit } from '../map/collision.ts';
import { addPuddle, type Puddle } from './puddle.ts';
import { RecoilDriver } from '../weapons/recoil.ts';
import { Viewmodel, loadWeaponGlb } from '../weapons/viewmodel.ts';
import { spawnProjectiles, stepProjectile, traceHitscan, type Projectile, type ShotHit, type TargetPose } from './ballistics.ts';
import { builtinWeapons, forgeLibrary, ownedWeapons, type RangeWeapon } from './catalog.ts';
import { RangeOverlay, type StatLine } from './overlay.ts';
import { Target, type TargetSpec, type ZombieTier } from './targets.ts';
import { RAIL_AMP, RAIL_X, RANGE_RAILS_Z, STATIC_X, ZOMBIE_SPAWN, buildRangeWorld, type RangeWorld } from './world.ts';

export interface RangeOptions {
  forgeBase: string;
  quality: 'low' | 'high';
  scale: number | null;
  backHref: string;
}

export interface ShotReport {
  ok: boolean;
  reason: string;
  seq: number;
  weaponKey: string;
  fireMode: string;
  spreadDeg: number;
  hits: ShotHit[];
}

interface Waiter {
  remaining: number;
  hits: ShotHit[];
  report: ShotReport;
  resolve: (r: ShotReport) => void;
}

const FRAME_SAMPLES = 600;
const DPS_WINDOW_MS = 1500;
const SENS = 0.0022;

const TARGETS: TargetSpec[] = [
  { id: 't10', kind: 'static', label: 'Dummy 10 m', x: STATIC_X, z: -10, hp: MAX_HP },
  { id: 't25', kind: 'static', label: 'Dummy 25 m', x: STATIC_X, z: -25, hp: MAX_HP },
  { id: 't50', kind: 'static', label: 'Dummy 50 m', x: STATIC_X, z: -50, hp: MAX_HP },
  { id: 'rail18', kind: 'rail', label: 'Rail 18 m', x: RAIL_X, z: RANGE_RAILS_Z[0], hp: MAX_HP, railAmp: RAIL_AMP, railSpeed: 2.4 },
  { id: 'rail35', kind: 'rail', label: 'Rail 35 m', x: RAIL_X, z: RANGE_RAILS_Z[1], hp: MAX_HP, railAmp: RAIL_AMP, railSpeed: 3.2 },
  { id: 'zombie', kind: 'zombie', label: 'Dummy zombie', x: ZOMBIE_SPAWN.x, z: ZOMBIE_SPAWN.z, hp: ZOMBIE_TIERS[0]!.hp },
];

function fmtS(v: number): string {
  return Number.isFinite(v) ? `${v.toFixed(2)} s` : 'no kill';
}

export class RangeApp {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly overlay: RangeOverlay;
  readonly move = newMoveState();
  readonly keys = new Set<string>();
  readonly targets: Target[] = [];
  readonly recoil = new RecoilDriver();
  readonly viewmodel: Viewmodel;
  readonly vfx: Vfx;
  private readonly puddles: Puddle[] = [];
  private readonly rayHit = newRayHit();
  private readonly tmpMuzzle = new Vector3();
  weapons: RangeWeapon[] = builtinWeapons();
  weapon: RangeWeapon;
  stats: WeaponStats;
  handling: WeaponHandling;
  ammo = 0;
  reloadUntil = 0;
  glbLoaded: string | null = null;
  ready = false;
  shotsFired = 0;
  shotsHit = 0;
  lastTarget: Target | null = null;
  fps = 0;
  private readonly opts: RangeOptions;
  private readonly world: RangeWorld;
  private readonly canvas: HTMLCanvasElement;
  private readonly frame: InputFrame = { seq: 0, fwd: 0, strafe: 0, jump: false, crouch: false, sprint: false, yaw: 0, pitch: 0, dt: SIM_DT };
  private projectiles: Projectile[] = [];
  private readonly waiters = new Map<number, Waiter>();
  private readonly dpsLog: { t: number; dmg: number }[] = [];
  private seq = 1;
  private projectileId = 1;
  private lastFireAt = -1e9;
  private acc = 0;
  private lastT = 0;
  private jumpQueued = false;
  private triggerHeld = false;
  private triggerPulled = false;
  private panelAcc = 0;
  private fpsAcc = 0;
  private fpsCount = 0;
  private readonly frameMs = new Float32Array(FRAME_SAMPLES);
  private frameN = 0;
  private frameHead = 0;
  private raf = 0;
  private equipToken = 0;
  private readonly tmpRight = new Vector3();

  constructor(canvas: HTMLCanvasElement, overlayParent: HTMLElement, opts: RangeOptions) {
    this.canvas = canvas;
    this.opts = opts;
    this.renderer = new WebGLRenderer({ canvas, antialias: opts.quality === 'high', powerPreference: 'high-performance', preserveDrawingBuffer: true });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NoToneMapping;
    const base = Math.min(window.devicePixelRatio || 1, opts.quality === 'high' ? 1.5 : 1);
    this.renderer.setPixelRatio(base * (opts.scale ?? 1));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera = new PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 220);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
    this.world = buildRangeWorld(this.scene);
    for (const spec of TARGETS) {
      const t = new Target(spec);
      if (t.kind === 'zombie') t.setTier(ZOMBIE_TIERS[0]!.id);
      this.targets.push(t);
      this.scene.add(t.group);
    }
    this.vfx = new Vfx(this.scene, opts.quality === 'high' ? 'high' : 'low');
    this.vfx.setWorld(this.world.world);
    this.puddles.push(addPuddle(this.scene, this.world.world, -1.6, -7.5, 1.5, 1.0, 1), addPuddle(this.scene, this.world.world, 5.2, -14, 1.2, 0.8, 4));
    this.vfx.setAtmosphere(this.scene.fog, 1, null);
    this.viewmodel = new Viewmodel(window.innerWidth / window.innerHeight);
    this.vfx.attachViewmodel(this.viewmodel.scene);
    this.overlay = new RangeOverlay(overlayParent, opts.backHref);
    this.overlay.onPick = key => void this.equip(key);
    this.weapon = this.weapons[0]!;
    this.stats = this.weapon.stats;
    this.handling = weaponHandling(this.stats);
    this.spawn();
    this.bindInput();
    window.addEventListener('resize', () => this.resize());
  }

  async init(): Promise<void> {
    await this.equip(this.weapon.key);
    this.loadCatalog();
    this.lastT = performance.now();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      this.tick(t);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private loadCatalog(): void {
    const owned = ownedWeapons(this.opts.forgeBase);
    this.weapons = [...builtinWeapons(), ...owned];
    this.overlay.setRack(this.weapons, this.weapon.key);
    void forgeLibrary(this.opts.forgeBase).then(lib => {
      if (lib.length) {
        const seen = new Set(this.weapons.map(w => w.key));
        this.weapons = [...this.weapons, ...lib.filter(w => !seen.has(w.key))];
        this.overlay.setRack(this.weapons, this.weapon.key);
      }
      this.fillRack();
      this.ready = true;
    });
  }

  private fillRack(): void {
    const withGlb = this.weapons.filter(w => w.glbUrl).slice(0, 7);
    withGlb.forEach((w, i) => {
      void loadWeaponGlb(w.glbUrl!)
        .then(src => {
          const obj = src.clone(true);
          const longest = this.longest(obj);
          obj.scale.multiplyScalar(0.55 / Math.max(0.05, longest));
          obj.rotation.set(0, Math.PI / 2, Math.PI / 2);
          obj.position.set(-1.8 + i * 0.6, 0.55, 0.32);
          this.world.rack.add(obj);
        })
        .catch(() => undefined);
    });
  }

  private longest(obj: Object3D): number {
    const size = new Box3().setFromObject(obj).getSize(new Vector3());
    return Math.max(size.x, size.y, size.z);
  }

  spawn(): void {
    this.move.pos.x = 0;
    this.move.pos.y = 0;
    this.move.pos.z = 0;
    this.move.vx = 0;
    this.move.vy = 0;
    this.move.vz = 0;
    this.move.grounded = true;
    this.move.crouch = false;
    this.look(0, 0);
  }

  async equip(key: string): Promise<boolean> {
    const w = this.weapons.find(x => x.key === key);
    if (!w) return false;
    const my = ++this.equipToken;
    this.weapon = w;
    this.stats = w.stats;
    this.handling = weaponHandling(w.stats);
    this.recoil.reset();
    this.ammo = w.stats.magSize;
    this.reloadUntil = 0;
    this.lastFireAt = -1e9;
    this.glbLoaded = null;
    this.overlay.setRack(this.weapons, w.key);
    this.renderWeaponPanel();
    this.vfx.emitWeapon(this.profile());
    if (w.glbUrl) {
      const ok = await this.viewmodel.setGlb(w.glbUrl, w.stats.weaponClass, w.muzzle);
      if (my === this.equipToken) this.glbLoaded = ok ? w.glbUrl : null;
      return ok;
    }
    this.viewmodel.setProcedural(w.stats.weaponClass);
    return true;
  }

  cycle(step: number): void {
    const i = this.weapons.findIndex(w => w.key === this.weapon.key);
    const n = this.weapons.length;
    const next = this.weapons[(((i + step) % n) + n) % n];
    if (next) void this.equip(next.key);
  }

  profile(w: RangeWeapon = this.weapon): VfxProfile {
    return this.vfx.profile({ name: w.name, stats: w.stats, key: w.key });
  }

  private profileByKey(key: string, stats: WeaponStats): VfxProfile {
    const w = this.weapons.find(x => x.key === key);
    return w ? this.profile(w) : this.vfx.profile({ name: stats.name, stats, key });
  }

  private renderWeaponPanel(): void {
    const w = this.stats;
    const h = this.handling;
    const m = weaponMetrics(w);
    const at = (d: number) => m.ranges.find(r => r.dist === d)!;
    const lines: StatLine[] = [
      { label: 'Archetype', value: `${m.archetype} (${w.weaponClass})` },
      { label: 'Damage', value: `${w.damage}${w.pellets > 1 ? ` x${w.pellets}` : ''} · head x${w.headMult}` },
      { label: 'Fire rate', value: `${w.rpm} rpm ${w.auto ? 'auto' : 'semi'}` },
      { label: 'Magazine', value: `${w.magSize} · reload ${(w.reloadMs / 1000).toFixed(2)} s` },
      { label: 'Falloff', value: `${w.falloffStart}-${w.range} m to x${w.falloffMin}` },
      { label: 'Spread hip/sprint/crouch', value: `${h.spreadHip} / ${h.spreadSprint} / ${h.spreadCrouch}°` },
      { label: 'Recoil', value: `${h.recoilPitch}° up ±${h.recoilYaw}° · ${h.recovery}°/s` },
      { label: 'Move', value: `x${w.moveMult}` },
    ];
    if (w.fireMode === 'projectile') lines.push({ label: 'Projectile', value: `${w.projectileSpeed.toFixed(0)} m/s${w.splashRadius > 0 ? ` · splash ${w.splashRadius} m` : ''}` });
    lines.push({ label: 'TTK 10/25/50', value: `${at(10).ttk.toFixed(2)} / ${at(25).ttk.toFixed(2)} / ${Number.isFinite(at(50).ttk) ? at(50).ttk.toFixed(2) : '-'} s` });
    lines.push({ label: 'Shots to kill', value: `${at(10).shotsToKill} / ${at(25).shotsToKill} / ${Number.isFinite(at(50).shotsToKill) ? at(50).shotsToKill : '-'}` });
    lines.push({ label: `Zombie waves ${ZOMBIE_TIERS.map(z => z.wave).join('/')}`, value: ZOMBIE_TIERS.map(z => (Number.isFinite(at(10).zombies[z.id]!) ? at(10).zombies[z.id]!.toFixed(1) : '-')).join(' / ') + ' s' });
    lines.push({ label: 'DPS', value: `${m.burstDps.toFixed(0)} burst · ${m.sustainedDps.toFixed(0)} sustained` });
    this.overlay.setWeapon(w.name, lines);
  }

  private renderMeasured(now: number): void {
    const t = this.lastTarget;
    const lines: StatLine[] = [];
    while (this.dpsLog.length && now - this.dpsLog[0]!.t > DPS_WINDOW_MS) this.dpsLog.shift();
    const dealt = this.dpsLog.reduce((s, e) => s + e.dmg, 0);
    const span = this.dpsLog.length ? Math.max(fireIntervalMs(this.stats), now - this.dpsLog[0]!.t) / 1000 : 0;
    const live = span > 0 ? dealt / span : 0;
    const dist = t ? this.distTo(t) : 10;
    lines.push({ label: 'Target', value: t ? `${t.label} · ${dist.toFixed(1)} m` : 'shoot a target' });
    lines.push({ label: 'DPS live', value: `${live.toFixed(0)} vs ${burstDpsAt(this.stats, dist).toFixed(0)} predicted`, tone: live > 0 ? undefined : 'dim' });
    if (t?.lastKill) {
      const k = t.lastKill;
      const pred = ttkAt(this.stats, k.dist, t.maxHp);
      const ratio = Number.isFinite(pred) && pred > 0 ? k.ttk / pred : 1;
      lines.push({ label: 'TTK measured', value: `${fmtS(k.ttk)} vs ${fmtS(pred)}`, tone: ratio <= 1.25 ? 'good' : 'bad' });
      lines.push({ label: 'Shots used', value: `${k.shots} for ${k.damage.toFixed(0)} dmg` });
    } else {
      lines.push({ label: 'TTK measured', value: t ? `${t.hp.toFixed(0)} / ${t.maxHp} hp left` : '-', tone: 'dim' });
      lines.push({ label: 'Shots used', value: t && t.engageStart !== null ? String(t.engageShots) : '-' });
    }
    lines.push({ label: 'Accuracy', value: this.shotsFired ? `${Math.round((this.shotsHit / this.shotsFired) * 100)}% of ${this.shotsFired}` : '-' });
    const z = this.targets.find(x => x.kind === 'zombie');
    if (z) lines.push({ label: 'Zombie', value: z.enabled ? `${z.tier} ${z.maxHp} hp · reached ${z.reached}` : 'off (V)' });
    this.overlay.setMeasured(lines);
  }

  distTo(t: Target): number {
    return Math.hypot(t.pose.x - this.move.pos.x, t.pose.z - this.move.pos.z);
  }

  private bindInput(): void {
    window.addEventListener('keydown', e => {
      if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
      if (e.repeat) return;
      this.setKey(e.code, true);
    });
    window.addEventListener('keyup', e => this.setKey(e.code, false));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.triggerHeld = false;
    });
    this.canvas.addEventListener('mousedown', e => {
      if (document.pointerLockElement !== this.canvas) {
        try {
          const r = this.canvas.requestPointerLock() as unknown;
          if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => undefined);
        } catch {
          return;
        }
        return;
      }
      if (e.button === 0) this.setTrigger(true);
    });
    window.addEventListener('mouseup', e => {
      if (e.button === 0) this.setTrigger(false);
    });
    document.addEventListener('mousemove', e => {
      if (document.pointerLockElement !== this.canvas) return;
      this.look(this.move.yaw - e.movementX * SENS, this.move.pitch - e.movementY * SENS);
    });
  }

  setKey(code: string, down: boolean): void {
    if (down) {
      if (code === 'Space' && !this.keys.has('Space')) this.jumpQueued = true;
      if (code === 'KeyR') this.reload();
      if (code === 'KeyQ') this.cycle(-1);
      if (code === 'KeyE') this.cycle(1);
      if (code === 'KeyZ') this.cycleZombie();
      if (code === 'KeyX') this.resetTargets();
      if (code === 'KeyV') this.toggleZombie();
      if (code === 'KeyB') location.assign(this.opts.backHref);
      const digit = /^Digit([1-9])$/.exec(code);
      if (digit) {
        const w = this.weapons[Number(digit[1]) - 1];
        if (w) void this.equip(w.key);
      }
      this.keys.add(code);
    } else {
      this.keys.delete(code);
    }
  }

  setTrigger(down: boolean): void {
    if (down && !this.triggerHeld) this.triggerPulled = true;
    this.triggerHeld = down;
  }

  look(yaw: number, pitch: number): void {
    this.move.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    this.move.pitch = Math.max(-1.45, Math.min(1.45, pitch));
  }

  cycleZombie(): void {
    const z = this.targets.find(t => t.kind === 'zombie');
    if (!z) return;
    const i = ZOMBIE_TIERS.findIndex(t => t.id === z.tier);
    const next = ZOMBIE_TIERS[(i + 1) % ZOMBIE_TIERS.length]!;
    this.setZombieTier(next.id);
    this.overlay.toast(`Zombie wave ${next.wave}: ${next.hp} hp, ${next.speed} m/s`, performance.now());
  }

  toggleZombie(on?: boolean): void {
    const z = this.targets.find(t => t.kind === 'zombie');
    if (!z) return;
    z.setEnabled(on ?? !z.enabled);
    this.overlay.toast(z.enabled ? 'Dummy zombie on' : 'Dummy zombie off', performance.now());
  }

  setZombieTier(tier: ZombieTier): void {
    this.targets.find(t => t.kind === 'zombie')?.setTier(tier);
  }

  resetTargets(): void {
    for (const t of this.targets) {
      t.reset();
      t.lastKill = null;
    }
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.lastTarget = null;
    this.dpsLog.length = 0;
  }

  reload(): void {
    const now = performance.now();
    if (this.reloadUntil > now || this.ammo >= this.stats.magSize) return;
    this.reloadUntil = now + this.stats.reloadMs;
  }

  get reloading(): boolean {
    return this.reloadUntil > performance.now();
  }

  stance(): { sprint: boolean; crouch: boolean; airborne: boolean } {
    const k = this.keys;
    const fwd = k.has('KeyW') || k.has('ArrowUp');
    return { sprint: (k.has('ShiftLeft') || k.has('ShiftRight')) && fwd && !this.move.crouch, crouch: this.move.crouch, airborne: !this.move.grounded };
  }

  eye(): V3 {
    return { x: this.move.pos.x, y: this.move.pos.y + eyeHeight(this.move.crouch), z: this.move.pos.z };
  }

  poses(): TargetPose[] {
    return this.targets.filter(t => t.alive && t.enabled).map(t => t.pose);
  }

  readonly wallCast = (o: V3, d: V3, far: number): number => this.world.world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, far);

  fireCooldownMs(): number {
    return Math.max(0, fireIntervalMs(this.stats) - (performance.now() - this.lastFireAt));
  }

  fireOnce(): Promise<ShotReport> {
    const now = performance.now();
    const w = this.stats;
    const base: ShotReport = { ok: false, reason: '', seq: 0, weaponKey: this.weapon.key, fireMode: w.fireMode, spreadDeg: 0, hits: [] };
    if (this.reloadUntil > now) return Promise.resolve({ ...base, reason: 'reloading' });
    if (this.reloadUntil !== 0 && this.reloadUntil <= now) {
      this.reloadUntil = 0;
      this.ammo = w.magSize;
    }
    if (this.ammo <= 0) {
      this.reload();
      return Promise.resolve({ ...base, reason: 'empty' });
    }
    if (now - this.lastFireAt < fireIntervalMs(w)) return Promise.resolve({ ...base, reason: 'cooldown' });
    this.lastFireAt = now;
    const seq = this.seq++ >>> 0;
    const eye = this.eye();
    const dir = yawPitchToDir(this.move.yaw, this.move.pitch, { x: 0, y: 0, z: 0 });
    const spread = effectiveSpreadDeg(this.handling, this.stance());
    this.tmpRight.set(Math.cos(this.move.yaw), 0, -Math.sin(this.move.yaw));
    const mx = eye.x + this.tmpRight.x * 0.18 + dir.x * 0.4;
    const my = eye.y - 0.15 + dir.y * 0.4;
    const mz = eye.z + this.tmpRight.z * 0.18 + dir.z * 0.4;
    for (const t of this.targets) if (t.alive && t.enabled) t.countShot();
    this.shotsFired++;
    const report: ShotReport = { ...base, ok: true, reason: 'ok', seq, spreadDeg: spread };
    let result: Promise<ShotReport>;
    const fx = this.profile();
    this.vfx.viewmodelShot(fx, this.viewmodel.muzzlePoint(this.tmpMuzzle));
    this.vfx.muzzleWorld(fx, mx, my, mz, dir.x, dir.y, dir.z, true);
    if (w.fireMode === 'hitscan') {
      const res = traceHitscan(w, eye, dir, spread, seq, this.poses(), this.wallCast);
      let n = 0;
      for (const p of res.pellets) {
        this.vfx.tracer(fx, mx, my, mz, p.end.x, p.end.y, p.end.z, true);
        if (p.hit || n >= 4) continue;
        const ex = p.end.x - eye.x;
        const ey = p.end.y - eye.y;
        const ez = p.end.z - eye.z;
        const d = Math.hypot(ex, ey, ez) || 1;
        const r = this.rayHit;
        if (this.world.world.raycastHit(eye.x, eye.y, eye.z, ex / d, ey / d, ez / d, d + 0.1, r)) {
          this.vfx.impact(fx, r.x, r.y, r.z, r.nx, r.ny, r.nz, r.surface, ex / d, ey / d, ez / d, 1, true);
          n++;
        }
      }
      this.applyHits(res.hits, now, now);
      report.hits = res.hits;
      result = Promise.resolve(report);
    } else {
      const spawned = spawnProjectiles(w, this.weapon.key, eye, dir, spread, seq, () => this.projectileId++);
      this.projectiles.push(...spawned);
      result = new Promise(resolve => this.waiters.set(seq, { remaining: spawned.length, hits: [], report, resolve }));
    }
    this.viewmodel.fired();
    const kick = this.recoil.kick(w, seq, this.move.crouch);
    this.look(this.move.yaw + kick.yaw, this.move.pitch + kick.pitch);
    this.ammo--;
    if (this.ammo <= 0) this.reloadUntil = now + w.reloadMs;
    return result;
  }

  private applyHits(hits: readonly ShotHit[], shotTime: number, now: number): void {
    let marker: 'body' | 'head' | 'kill' | null = null;
    let any = false;
    for (const h of hits) {
      const t = this.targets.find(x => x.id === h.targetId);
      if (!t || !t.alive || !t.enabled) continue;
      const head = h.zone === HIT_ZONE_HEAD && !h.splash;
      const killed = t.hit(h.damage, head, shotTime, now, this.distTo(t));
      if (!h.splash || killed) {
        const e = this.eye();
        const dx = h.point.x - e.x;
        const dy = h.point.y - e.y;
        const dz = h.point.z - e.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        if (t.kind === 'zombie') this.vfx.hitZombie(this.profile(), h.point.x, h.point.y, h.point.z, dx / d, dy / d, dz / d, head, killed, true);
        else this.vfx.hitPlayer(this.profile(), h.point.x, h.point.y, h.point.z, dx / d, dy / d, dz / d, head, killed, true);
      }
      this.overlay.damage(h.damage, h.splash ? 'splash' : head ? 'head' : 'body', t.id, h.point.x, h.point.y + 0.15, h.point.z, now);
      this.dpsLog.push({ t: now, dmg: h.damage });
      this.lastTarget = t;
      if (!h.splash) any = true;
      if (killed) {
        marker = 'kill';
        const k = t.lastKill!;
        const pred = ttkAt(this.stats, k.dist, t.maxHp);
        this.overlay.toast(`${t.label} down: ${fmtS(k.ttk)} in ${k.shots} shots (predicted ${fmtS(pred)})`, now);
      } else if (marker !== 'kill') {
        marker = head || marker === 'head' ? 'head' : 'body';
      }
    }
    if (any) this.shotsHit++;
    if (marker) this.overlay.hitMarker(marker, now);
  }

  private stepProjectiles(dt: number): void {
    if (this.projectiles.length === 0) return;
    const steps = Math.max(1, Math.ceil(dt / 0.016));
    const h = dt / steps;
    const now = performance.now();
    for (let s = 0; s < steps && this.projectiles.length; s++) {
      const poses = this.poses();
      const keep: Projectile[] = [];
      for (const p of this.projectiles) {
        const imp = stepProjectile(p, h, poses, this.wallCast);
        if (!imp) {
          keep.push(p);
          continue;
        }
        const pfx = this.profileByKey(p.weaponKey, p.w);
        if (p.w.splashRadius > 0) this.vfx.explode(pfx, imp.point.x, imp.point.y, imp.point.z, p.w.splashRadius);
        else if (!imp.hits.some(x => !x.splash)) this.vfx.projectileImpact(pfx, imp.point.x, imp.point.y, imp.point.z, p.vx, p.vy, p.vz, 0);
        const waiter = this.waiters.get(p.seq);
        const shotTime = waiter ? now - p.age * 1000 : now;
        this.applyHits(imp.hits, shotTime, now);
        if (waiter) {
          waiter.hits.push(...imp.hits);
          waiter.remaining--;
          if (waiter.remaining <= 0) {
            this.waiters.delete(p.seq);
            waiter.report.hits = waiter.hits;
            waiter.resolve(waiter.report);
          }
        }
      }
      this.projectiles = keep;
    }
  }

  aimAt(id: string, zone: 'head' | 'body'): boolean {
    const t = this.targets.find(x => x.id === id);
    if (!t) return false;
    const eye = this.eye();
    const ty = t.pose.y + (zone === 'head' ? headCenterY(t.pose.crouch) : AIM_BODY_Y);
    const dx = t.pose.x - eye.x;
    const dy = ty - eye.y;
    const dz = t.pose.z - eye.z;
    this.recoil.reset();
    this.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
    return true;
  }

  stand(x: number, z: number, yaw = 0): void {
    this.move.pos.x = x;
    this.move.pos.y = 0;
    this.move.pos.z = z;
    this.move.vx = 0;
    this.move.vz = 0;
    this.move.vy = 0;
    this.move.grounded = true;
    this.look(yaw, 0);
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewmodel.setAspect(w / h);
  }

  private simStep(): void {
    const f = this.frame;
    const k = this.keys;
    f.seq++;
    f.fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    f.strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    f.jump = this.jumpQueued;
    this.jumpQueued = false;
    f.crouch = k.has('KeyC') || k.has('ControlLeft');
    f.sprint = k.has('ShiftLeft') || k.has('ShiftRight');
    f.yaw = this.move.yaw;
    f.pitch = this.move.pitch;
    f.dt = SIM_DT;
    stepMove(this.move, f, this.world.world, this.stats.moveMult);
  }

  private recordFrame(ms: number): void {
    this.frameMs[this.frameHead] = ms;
    this.frameHead = (this.frameHead + 1) % FRAME_SAMPLES;
    if (this.frameN < FRAME_SAMPLES) this.frameN++;
    this.fpsAcc += ms;
    this.fpsCount++;
    if (this.fpsAcc >= 500) {
      this.fps = Math.round((this.fpsCount * 1000) / this.fpsAcc);
      this.fpsAcc = 0;
      this.fpsCount = 0;
    }
  }

  resetFrameStats(): void {
    this.frameN = 0;
    this.frameHead = 0;
  }

  frameStats(): { avgMs: number; p5Ms: number; p95Ms: number; fps: number; samples: number } {
    const n = this.frameN;
    if (n === 0) return { avgMs: 0, p5Ms: 0, p95Ms: 0, fps: 0, samples: 0 };
    const arr = Array.from(this.frameMs.subarray(0, n)).sort((a, b) => a - b);
    const avg = arr.reduce((s, v) => s + v, 0) / n;
    const pick = (q: number) => arr[Math.min(n - 1, Math.max(0, Math.floor(q * (n - 1))))]!;
    return { avgMs: avg, p5Ms: pick(0.05), p95Ms: pick(0.95), fps: avg > 0 ? 1000 / avg : 0, samples: n };
  }

  private tick(t: number): void {
    const raw = t - this.lastT;
    this.lastT = t;
    if (raw > 0) this.recordFrame(raw);
    const dt = Math.min(0.25, Math.max(0, raw / 1000));
    this.acc += dt;
    let steps = 0;
    while (this.acc >= SIM_DT && steps < 15) {
      this.simStep();
      this.acc -= SIM_DT;
      steps++;
    }
    if (steps === 15) this.acc = 0;
    const back = this.recoil.recover(this.stats, dt);
    if (back.pitch !== 0 || back.yaw !== 0) this.look(this.move.yaw + back.yaw, this.move.pitch + back.pitch);
    const now = performance.now();
    if (this.reloadUntil !== 0 && this.reloadUntil <= now) {
      this.reloadUntil = 0;
      this.ammo = this.stats.magSize;
    }
    if (this.triggerPulled || (this.triggerHeld && this.stats.auto)) {
      this.triggerPulled = false;
      void this.fireOnce();
    }
    this.stepProjectiles(dt);
    const player = { x: this.move.pos.x, z: this.move.pos.z };
    for (const target of this.targets) target.update(dt, this.camera, player);
    this.camera.position.set(this.move.pos.x, this.move.pos.y + eyeHeight(this.move.crouch), this.move.pos.z);
    this.camera.rotation.set(this.move.pitch, this.move.yaw, 0);
    this.camera.updateMatrixWorld();
    this.vfx.update(dt, this.camera);
    this.vfx.finishProjectiles(this.syncProjectiles(dt));
    const k = this.keys;
    const moving = k.has('KeyW') || k.has('KeyA') || k.has('KeyS') || k.has('KeyD') ? 1 : 0;
    this.viewmodel.update(dt, moving);
    const spread = effectiveSpreadDeg(this.handling, this.stance());
    const h = window.innerHeight;
    const focal = h / 2 / Math.tan((this.camera.fov * Math.PI) / 360);
    this.overlay.setCrosshair(Math.tan((spread * Math.PI) / 180) * focal + 4);
    this.overlay.setAmmo(this.ammo, this.stats.magSize, this.reloading);
    this.overlay.update(this.camera, window.innerWidth, h, now);
    this.panelAcc += dt;
    if (this.panelAcc > 0.12) {
      this.panelAcc = 0;
      this.renderMeasured(now);
      this.overlay.setFps(`${this.fps} FPS · ${this.renderer.info.render.calls} draws`);
    }
    this.render();
  }

  private syncProjectiles(dt: number): number {
    let i = 0;
    for (const p of this.projectiles) {
      if (i >= this.vfx.maxProjectiles) break;
      this.vfx.projectile(i, this.profileByKey(p.weaponKey, p.w), p.x, p.y, p.z, p.vx, p.vy, p.vz, dt, (p.id % 97) / 97);
      i++;
    }
    return i;
  }

  private render(): void {
    const r = this.renderer;
    r.info.autoReset = false;
    r.info.reset();
    this.vfx.applyShake(this.camera);
    r.setRenderTarget(null);
    r.render(this.scene, this.camera);
    const prev = r.autoClear;
    r.autoClear = false;
    r.clearDepth();
    r.render(this.viewmodel.scene, this.viewmodel.camera);
    r.autoClear = prev;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    for (const t of this.targets) t.dispose();
    for (const p of this.puddles) p.dispose();
    this.vfx.dispose();
    this.world.dispose();
    this.overlay.dispose();
    this.renderer.dispose();
  }
}
