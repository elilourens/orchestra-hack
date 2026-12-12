import {
  AgXToneMapping,
  Color,
  Fog,
  FogExp2,
  NoToneMapping,
  ACESFilmicToneMapping,
  NeutralToneMapping,
  PerspectiveCamera,
  Scene,
  SpotLight,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type ToneMapping,
} from 'three';
import {
  DEFAULT_MODE,
  STAMINA_MAX,
  WAVE_PHASE_ACTIVE,
  WAVE_PHASE_INTERMISSION,
  ZOMBIE_STATE_DEAD,
  canSprint,
  newStamina,
  spendJump,
  stepStamina,
  type GameMode,
  HIT_ZONE_HEAD,
  INTERP_DELAY_MS,
  POSE_FLAG_CROUCH,
  POSE_FLAG_GROUNDED,
  POSE_FLAG_SPRINT,
  POSE_SEND_HZ,
  SIM_DT,
  eyeHeight,
  fireIntervalMs,
  headCenterY,
  hitPlayer,
  pointInBox,
  presetWeapon,
  spreadDirection,
  starterByUrl,
  validateMapManifest,
  yawPitchToDir,
  type MapManifest,
  type Teleport,
  type V3,
  type WeaponStats,
} from '@oh/shared';
import type { LoadedMap } from '../map/loader.ts';
import type { PostChain } from '../render/post.ts';
import type { Net} from '../net/net.ts';
import { type HitView, type LocalPoseView, type ProjectileView, type ShotView, type WeaponView, type ZombieHitView } from '../net/net.ts';
import { Horde } from '../zombies/horde.ts';
import type { Snapshot } from '../net/interp.ts';
import { InputHistory, reconcile } from './predict.ts';
import { newMoveState, stepMove, type InputFrame } from './controller.ts';
import { Avatar } from '../players/remote.ts';
import { Vfx, type VfxEventType } from '../vfx/vfx.ts';
import type { VfxOptions } from '../vfx/settings.ts';
import type { VfxProfile } from '../vfx/profile.ts';
import { newRayHit } from '../map/collision.ts';
import { Viewmodel } from '../weapons/viewmodel.ts';
import { RecoilDriver } from '../weapons/recoil.ts';
import { Hud, type ScoreRow } from '../ui/hud.ts';
import { CrateSystem } from './crate/crate.ts';

export interface MapEntry {
  id: string;
  name: string;
}

export interface RemoteState {
  id: string;
  name: string;
  alive: boolean;
  hp: number;
  kills: number;
  deaths: number;
  pos: { x: number; y: number; z: number };
  crouch: boolean;
  weaponId: string;
  weaponGlb: string;
  characterGlb: string;
}

export type GameAction = 'forward' | 'back' | 'left' | 'right' | 'jump' | 'crouch' | 'sprint' | 'reload' | 'primary' | 'secondary' | 'scoreboard';

export const DEFAULT_BINDS: Record<GameAction, string> = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  crouch: 'ControlLeft',
  sprint: 'ShiftLeft',
  reload: 'KeyR',
  primary: 'Digit1',
  secondary: 'Digit2',
  scoreboard: 'Tab',
};

const ALT_BINDS: Partial<Record<GameAction, string[]>> = {
  forward: ['ArrowUp'],
  back: ['ArrowDown'],
  crouch: ['KeyC'],
  sprint: ['ShiftRight'],
};

export interface ZombieState {
  id: string;
  hp: number;
  maxHp: number;
  state: number;
  pos: { x: number; y: number; z: number };
  dead: boolean;
  visible: boolean;
}

const FRAME_SAMPLES = 600;

function toneMappingOf(s: string): ToneMapping {
  if (s === 'aces') return ACESFilmicToneMapping;
  if (s === 'neutral') return NeutralToneMapping;
  if (s === 'none') return NoToneMapping;
  return AgXToneMapping;
}

export class Game {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly net: Net;
  readonly hud: Hud;
  readonly quality: 'low' | 'high';
  readonly canvas: HTMLCanvasElement;
  map: LoadedMap | null = null;
  manifest: MapManifest | null = null;
  private post: PostChain | null = null;
  private flashlight: SpotLight | null = null;
  readonly move = newMoveState();
  private readonly history = new InputHistory(240);
  private readonly frame: InputFrame = { seq: 0, fwd: 0, strafe: 0, jump: false, crouch: false, sprint: false, yaw: 0, pitch: 0, dt: SIM_DT };
  private seq = 0;
  private fireSeq = 1;
  private acc = 0;
  private sendAcc = 0;
  private lastT = 0;
  private time = 0;
  readonly keys = new Set<string>();
  private jumpQueued = false;
  private triggerHeld = false;
  private triggerPulled = false;
  private lastSpawnSeq = -1;
  private lastCorrection = -1;
  private spawned = false;
  private eyeY = 1.62;
  private readonly avatars = new Map<string, Avatar>();
  private readonly snap: Snapshot = { t: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, flags: 0 };
  readonly vfx: Vfx;
  private weaponFx: VfxProfile | null = null;
  private readonly rayHit = newRayHit();
  private readonly tmpMuzzle = new Vector3();
  readonly viewmodel: Viewmodel;
  readonly recoil = new RecoilDriver();
  private equippedId = -1n;
  stats: WeaponStats = presetWeapon('pistol');
  ammo = 0;
  private reloadUntil = 0;
  private lastFireAt = -1e9;
  hits = 0;
  kills = 0;
  zombieHits = 0;
  predictedZombieHits = 0;
  zombieKillsLocal = 0;
  readonly stamina = newStamina();
  sprinting = false;
  mode: GameMode = DEFAULT_MODE;
  readonly horde: Horde;
  readonly crates: CrateSystem;
  maxSpeedSeen = 0;
  corrections = 0;
  sensitivity = 1;
  invertY = false;
  binds: Record<GameAction, string> = { ...DEFAULT_BINDS };
  slots: { primary: bigint | null; secondary: bigint | null } = { primary: null, secondary: null };
  private readonly abort = new AbortController();
  private raf = 0;
  private lastPosX = 0;
  private lastPosZ = 0;
  private readonly frameMs = new Float32Array(FRAME_SAMPLES);
  private frameN = 0;
  private frameHead = 0;
  fps = 0;
  private fpsAcc = 0;
  private fpsCount = 0;
  private boardAcc = 0;
  private teleportPending: Teleport | null = null;
  private teleportCooldown = 0;
  private readonly tmpDir: V3 = { x: 0, y: 0, z: 0 };
  private readonly tmpPellet: V3 = { x: 0, y: 0, z: 0 };
  private readonly tmpEye: V3 = { x: 0, y: 0, z: 0 };
  private readonly tmpV = new Vector3();
  private readonly tmpRight = new Vector3();
  private loading: Promise<void> | null = null;
  glbUrl: string | null = null;
  lastFireResult = '';
  onMapLoaded: ((m: LoadedMap) => void) | null = null;
  private basePixelRatio = 1;
  renderScale = 1;
  private scaleAccMs = 0;
  private scaleFrames = 0;
  fixedScale: number | null = null;

  constructor(canvas: HTMLCanvasElement, net: Net, hudParent: HTMLElement, quality: 'low' | 'high') {
    this.canvas = canvas;
    this.net = net;
    this.quality = quality;
    this.renderer = new WebGLRenderer({ canvas, antialias: quality === 'high', powerPreference: 'high-performance', preserveDrawingBuffer: true });
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, quality === 'high' ? 1.5 : 1);
    this.renderer.setPixelRatio(this.basePixelRatio * this.renderScale);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera = new PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 400);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
    this.hud = new Hud(hudParent);
    this.vfx = new Vfx(this.scene, quality);
    this.horde = new Horde(this.scene);
    this.crates = new CrateSystem(this);
    net.onZombieHit(h => this.onZombieHit(h));
    net.onDisconnect(() => this.hud.setDisconnected(true));
    this.viewmodel = new Viewmodel(window.innerWidth / window.innerHeight);
    this.viewmodel.setProcedural('pistol');
    this.vfx.attachViewmodel(this.viewmodel.scene);
    net.onProjectileGone(p => this.onProjectileGone(p));
    const sig = { signal: this.abort.signal };
    window.addEventListener('resize', () => this.resize(), sig);
    net.onLocalPose(p => this.onLocalPose(p));
    net.onHit(h => this.onHit(h));
    net.onShot(s => this.onShot(s));
    this.bindInput();
  }

  maxRenderScale = 1;
  postEnabled = true;

  setRenderScale(scale: number): void {
    const next = Math.min(this.maxRenderScale, Math.max(0.4, Math.round(scale * 20) / 20));
    if (next === this.renderScale) return;
    this.renderScale = next;
    this.renderer.setPixelRatio(this.basePixelRatio * next);
    this.post?.setPixelRatio(this.basePixelRatio * next);
    this.resize();
  }

  private adaptScale(ms: number): void {
    if (this.fixedScale !== null) return;
    this.scaleAccMs += ms;
    this.scaleFrames++;
    if (this.scaleAccMs < 1500) return;
    const avg = this.scaleAccMs / this.scaleFrames;
    this.scaleAccMs = 0;
    this.scaleFrames = 0;
    if (avg > 24) this.setRenderScale(this.renderScale - 0.15);
    else if (avg < 13 && this.renderScale < this.maxRenderScale) this.setRenderScale(this.renderScale + 0.05);
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewmodel.setAspect(w / h);
    this.post?.setSize(w, h);
  }

  private bindInput(): void {
    const sig = { signal: this.abort.signal };
    const interactive = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.tagName === 'BUTTON' || el.tagName === 'A' || el.isContentEditable);
    };
    window.addEventListener(
      'keydown',
      e => {
        if (interactive(e.target) && !this.locked) return;
        this.setKey(e.code, true);
        if (this.locked && (e.code === this.binds.scoreboard || e.code === this.binds.jump || e.code === 'Tab' || e.code === 'Space')) e.preventDefault();
      },
      sig,
    );
    window.addEventListener('keyup', e => this.setKey(e.code, false), sig);
    window.addEventListener(
      'blur',
      () => {
        this.keys.clear();
        this.triggerHeld = false;
      },
      sig,
    );
    document.addEventListener('pointerlockerror', () => this.hud.toast('Mouse capture was refused: click the view again or press Esc for the menu'), sig);
    this.canvas.addEventListener(
      'mousedown',
      e => {
        if (!this.locked) {
          try {
            const r = this.canvas.requestPointerLock() as unknown;
            if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => this.hud.toast('Mouse capture was refused: click the view again'));
          } catch {
            this.hud.toast('Mouse capture is not available in this browser');
          }
          return;
        }
        if (e.button === 0) this.setTrigger(true);
      },
      sig,
    );
    window.addEventListener(
      'mouseup',
      e => {
        if (e.button === 0) this.setTrigger(false);
      },
      sig,
    );
    document.addEventListener(
      'mousemove',
      e => {
        if (!this.locked) return;
        const k = 0.0022 * this.sensitivity;
        this.look(this.move.yaw - e.movementX * k, this.move.pitch - e.movementY * k * (this.invertY ? -1 : 1));
      },
      sig,
    );
  }

  held(a: GameAction): boolean {
    if (this.keys.has(this.binds[a])) return true;
    for (const c of ALT_BINDS[a] ?? []) if (this.keys.has(c)) return true;
    return false;
  }

  setBinds(b: Partial<Record<GameAction, string>>): void {
    const next = { ...DEFAULT_BINDS };
    for (const k of Object.keys(next) as GameAction[]) {
      const v = b[k];
      if (typeof v === 'string' && /^[A-Za-z0-9]+$/.test(v)) next[k] = v;
    }
    this.binds = next;
  }

  switchSlot(slot: 'primary' | 'secondary'): void {
    const id = this.slots[slot];
    const me = this.net.me;
    if (id === null || !me || me.weaponId === id) return;
    void this.net.equipWeapon(id).catch(() => this.hud.toast('Cannot switch weapons right now'));
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  setKey(code: string, down: boolean): void {
    if (down) {
      if (code === this.binds.jump && !this.keys.has(code)) this.jumpQueued = true;
      if (code === this.binds.reload) this.reload();
      if (code === this.binds.scoreboard) this.hud.showBoard(true);
      if (code === this.binds.primary && !this.keys.has(code)) this.switchSlot('primary');
      if (code === this.binds.secondary && !this.keys.has(code)) this.switchSlot('secondary');
      if (!this.keys.has(code)) this.crates.key(code);
      this.keys.add(code);
    } else {
      this.keys.delete(code);
      if (code === this.binds.scoreboard) this.hud.showBoard(false);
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

  async fetchMaps(): Promise<{ entries: MapEntry[]; def: string }> {
    let order: string[] = [];
    let def = '';
    try {
      const r = await fetch('/maps/index.json');
      if (r.ok) {
        const j = (await r.json()) as { default?: string; order?: string[] };
        order = Array.isArray(j.order) ? j.order.filter(s => typeof s === 'string') : [];
        def = typeof j.default === 'string' ? j.default : '';
      }
    } catch {
      order = [];
    }
    if (order.length === 0) order = ['corgi-horror', 'corgi-cafe'];
    const entries: MapEntry[] = [];
    for (const id of order) {
      const m = await this.fetchManifest(id).catch(() => null);
      if (m) entries.push({ id: m.id, name: m.name });
    }
    if (!def || !entries.some(e => e.id === def)) def = entries[0]?.id ?? '';
    return { entries, def };
  }

  async fetchManifest(id: string): Promise<MapManifest> {
    const r = await fetch(`/maps/${id}/map.json`);
    if (!r.ok) throw new Error(`map ${id} not found`);
    const v = validateMapManifest(await r.json());
    if (!v.ok) throw new Error(`map ${id} invalid: ${v.errors.join('; ')}`);
    return v.manifest;
  }

  async loadMap(id: string, onProgress?: (f: number) => void): Promise<void> {
    if (this.manifest?.id === id && this.map) return;
    const manifest = await this.fetchManifest(id);
    const { loadMap } = await import('../map/loader.ts');
    this.post?.dispose();
    this.post = null;
    this.map?.dispose();
    this.map = null;
    if (this.flashlight) {
      this.camera.remove(this.flashlight);
      this.camera.remove(this.flashlight.target);
      this.flashlight.dispose();
      this.flashlight = null;
    }
    const L = manifest.lighting;
    this.scene.background = new Color(L.background);
    const f = manifest.fog;
    this.scene.fog = f.type === 'exp2' ? new FogExp2(new Color(f.color), f.density) : f.type === 'linear' ? new Fog(new Color(f.color), f.near, f.far) : null;
    this.camera.near = manifest.camera.near;
    const fogReach = f.type === 'exp2' && f.density > 0 ? 2.4 / f.density : f.type === 'linear' ? f.far : Infinity;
    this.camera.far = Math.max(20, Math.min(manifest.camera.far, fogReach));
    this.camera.fov = manifest.camera.fov;
    this.camera.updateProjectionMatrix();
    const usePost = this.quality === 'high' && this.postEnabled;
    this.renderer.toneMapping = usePost ? NoToneMapping : toneMappingOf(L.toneMapping);
    this.renderer.toneMappingExposure = L.exposure;
    this.map = await loadMap(manifest, this.renderer, this.scene, onProgress);
    this.manifest = manifest;
    this.vfx.setWorld(this.map.world);
    this.vfx.setAtmosphere(this.scene.fog, L.flashlight ? 0.55 : 0.9, L.flashlight ? { color: new Color(L.flashlight.color), angle: L.flashlight.angle } : null);
    if (L.flashlight) {
      const fl = new SpotLight(new Color(L.flashlight.color), L.flashlight.intensity, L.flashlight.distance, L.flashlight.angle, 0.55, 1.6);
      fl.position.set(0.15, -0.1, 0);
      fl.target.position.set(0, 0, -1);
      this.camera.add(fl);
      this.camera.add(fl.target);
      this.flashlight = fl;
    }
    if (usePost) {
      const { PostChain } = await import('../render/post.ts');
      const q = new URLSearchParams(location.search);
      const postSpec = { ...manifest.post, bloom: manifest.post.bloom && q.get('bloom') !== '0', grade: q.get('grade') === '0' ? ('none' as const) : manifest.post.grade };
      this.post = new PostChain(this.renderer, this.scene, this.camera, postSpec, L, window.innerWidth, window.innerHeight);
      this.post.setPixelRatio(this.basePixelRatio * this.renderScale);
    }
    this.spawned = false;
    this.lastSpawnSeq = -1;
    this.onMapLoaded?.(this.map);
  }

  async enter(mapId: string, spawnHint: number, onProgress?: (f: number) => void, mode: GameMode = this.mode): Promise<void> {
    if (this.loading) await this.loading.catch(() => undefined);
    this.mode = mode;
    const run = async () => {
      await this.loadMap(mapId, onProgress);
      const prevSpawn = this.net.localPose?.spawnSeq ?? -1;
      this.spawned = false;
      await this.net.joinMatch(mapId, spawnHint, mode);
      const deadline = performance.now() + 10000;
      while (performance.now() < deadline) {
        const me = this.net.me;
        const lp = this.net.localPose;
        if (me && me.mapId === mapId && me.alive && lp && (lp.spawnSeq !== prevSpawn || this.spawned)) {
          this.snapToServer(lp);
          break;
        }
        await new Promise(r => setTimeout(r, 30));
      }
    };
    this.loading = run();
    try {
      await this.loading;
    } finally {
      this.loading = null;
    }
  }

  private snapToServer(p: LocalPoseView): void {
    this.move.pos.x = p.x;
    this.move.pos.y = p.y;
    this.move.pos.z = p.z;
    this.move.vx = 0;
    this.move.vy = 0;
    this.move.vz = 0;
    this.move.grounded = true;
    this.move.crouch = false;
    this.look(p.yaw, 0);
    this.eyeY = p.y + eyeHeight(false);
    this.history.clear();
    this.lastSpawnSeq = p.spawnSeq;
    this.lastCorrection = p.correction;
    this.spawned = true;
    this.ammo = this.stats.magSize;
    this.reloadUntil = 0;
    const fresh = newStamina();
    this.stamina.value = fresh.value;
    this.stamina.sinceDrainMs = fresh.sinceDrainMs;
    this.stamina.exhausted = false;
    this.lastPosX = p.x;
    this.lastPosZ = p.z;
  }

  private onLocalPose(p: LocalPoseView): void {
    if (!this.map) return;
    if (p.spawnSeq !== this.lastSpawnSeq) {
      this.snapToServer(p);
      return;
    }
    const grounded = (p.flags & POSE_FLAG_GROUNDED) !== 0;
    const crouch = (p.flags & POSE_FLAG_CROUCH) !== 0;
    if (p.correction !== this.lastCorrection) {
      this.lastCorrection = p.correction;
      this.corrections++;
      reconcile(this.move, this.history, p.seq, p.x, p.y, p.z, this.map.world, this.stats.moveMult, { grounded, crouch, vx: 0, vy: 0, vz: 0 });
      return;
    }
    const predicted = this.history.predictedAt(p.seq);
    if (predicted && Math.hypot(predicted.px - p.x, predicted.py - p.y, predicted.pz - p.z) > 0.08) {
      this.corrections++;
      reconcile(this.move, this.history, p.seq, p.x, p.y, p.z, this.map.world, this.stats.moveMult, { grounded, crouch, vx: this.move.vx, vy: grounded ? 0 : this.move.vy, vz: this.move.vz });
      return;
    }
    this.history.dropThrough(p.seq);
  }

  private nameOf(id: string): string {
    return this.net.players.get(id)?.name ?? id.slice(-4);
  }

  private profileOf(weaponId: bigint): VfxProfile | null {
    const w = this.net.weapon(weaponId);
    return w ? this.vfx.profile({ name: w.name, stats: w.stats, prompt: w.prompt, key: w.id.toString() }) : null;
  }

  private hitDir(attacker: string, x: number, y: number, z: number, out: V3): V3 {
    let ox = this.camera.position.x;
    let oy = this.camera.position.y;
    let oz = this.camera.position.z;
    if (attacker !== this.net.localId) {
      const a = this.avatars.get(attacker);
      if (a) {
        ox = a.group.position.x;
        oy = a.group.position.y + 1.4;
        oz = a.group.position.z;
      }
    }
    const dx = x - ox;
    const dy = y - oy;
    const dz = z - oz;
    const d = Math.hypot(dx, dy, dz) || 1;
    out.x = dx / d;
    out.y = dy / d;
    out.z = dz / d;
    return out;
  }

  private onZombieHit(h: ZombieHitView): void {
    this.horde.flash(h.zombieId);
    const d = this.hitDir(h.attacker, h.x, h.y, h.z, this.tmpPellet);
    this.vfx.hitZombie(this.profileOf(h.weaponId), h.x, h.y, h.z, d.x, d.y, d.z, h.zone === HIT_ZONE_HEAD, h.killed, h.attacker === this.net.localId);
    if (h.attacker !== this.net.localId) return;
    this.zombieHits++;
    this.hud.hitMarker(h.zone === HIT_ZONE_HEAD, h.killed);
    if (h.killed) {
      this.zombieKillsLocal++;
      const w = this.net.weapon(h.weaponId);
      this.hud.killFeed(`${this.nameOf(h.attacker)} [${w?.name ?? 'weapon'}] zombie`, performance.now());
    }
  }

  private onHit(h: HitView): void {
    const me = this.net.localId;
    if (h.zombieId !== 0n) {
      if (h.victim === me) {
        this.hud.damageFlash();
        this.vfx.shake(0.18);
      } else {
        this.vfx.hitPlayer(null, h.x, h.y, h.z, 0, -0.3, 0, false, h.killed, false);
      }
      if (h.killed) this.hud.killFeed(`zombie mauled ${this.nameOf(h.victim)}`, performance.now());
      return;
    }
    if (h.attacker === me) {
      this.hits++;
      this.hud.hitMarker(h.zone === HIT_ZONE_HEAD, h.killed);
      if (h.killed && h.victim !== me) this.kills++;
    }
    if (h.victim === me) {
      this.hud.damageFlash();
      this.vfx.shake(0.22);
    } else {
      const d = this.hitDir(h.attacker, h.x, h.y, h.z, this.tmpPellet);
      this.vfx.hitPlayer(this.profileOf(h.weaponId), h.x, h.y, h.z, d.x, d.y, d.z, h.zone === HIT_ZONE_HEAD, h.killed, h.attacker === me);
    }
    if (h.killed) {
      const w = this.net.weapon(h.weaponId);
      const killer = h.attacker === h.victim ? 'world' : this.nameOf(h.attacker);
      this.hud.killFeed(`${killer} [${w?.name ?? 'weapon'}] ${this.nameOf(h.victim)}`, performance.now());
    }
  }

  private onShot(s: ShotView): void {
    if (s.shooter === this.net.localId) return;
    const w = this.net.weapon(s.weaponId);
    const p = this.profileOf(s.weaponId);
    if (!w || !p) return;
    const hl = Math.hypot(s.dx, s.dz) || 1;
    const rx = -s.dz / hl;
    const rz = s.dx / hl;
    const mx = s.ox + s.dx * 0.55 + rx * 0.16;
    const my = s.oy - 0.18 + s.dy * 0.55;
    const mz = s.oz + s.dz * 0.55 + rz * 0.16;
    this.vfx.muzzleWorld(p, mx, my, mz, s.dx, s.dy, s.dz, false);
    if (w.stats.fireMode !== 'hitscan') return;
    const world = this.map?.world;
    const range = w.stats.range;
    const n = Math.min(w.stats.pellets, 8);
    const seed = (Math.random() * 0x7fffffff) | 0;
    const dir = this.tmpDir;
    dir.x = s.dx;
    dir.y = s.dy;
    dir.z = s.dz;
    for (let i = 0; i < n; i++) {
      const pd = i > 0 || w.stats.pellets > 1 ? spreadDirection(dir, w.stats.spreadDeg, seed, i, this.tmpPellet) : dir;
      const hit = !!world && world.raycastHit(s.ox, s.oy, s.oz, pd.x, pd.y, pd.z, range, this.rayHit);
      let d = hit ? this.rayHit.dist : range;
      let wallHit = hit;
      if (i === 0 && s.dist > 0 && d > s.dist + 0.3) {
        d = s.dist;
        wallHit = false;
      }
      this.vfx.tracer(p, mx, my, mz, s.ox + pd.x * d, s.oy + pd.y * d, s.oz + pd.z * d, false);
      if (wallHit && i < 3) {
        const r = this.rayHit;
        this.vfx.impact(p, r.x, r.y, r.z, r.nx, r.ny, r.nz, r.surface, pd.x, pd.y, pd.z, 1, true);
      }
    }
  }

  private onProjectileGone(pv: ProjectileView): void {
    const w = this.net.weapon(pv.weaponId);
    const p = this.profileOf(pv.weaponId);
    if (!w || !p) return;
    const dt = Math.min(0.25, (performance.now() - pv.recvMs) / 1000);
    const reach = Math.hypot(pv.vx, pv.vy, pv.vz) * dt + 1.2;
    const sp = Math.hypot(pv.vx, pv.vy, pv.vz) || 1;
    const along = ((pv.x - pv.sx) * pv.vx + (pv.y - pv.sy) * pv.vy + (pv.z - pv.sz) * pv.vz) / sp;
    const back = Math.min(12, Math.max(0.5, along - 0.3));
    this.vfx.projectileImpact(p, pv.x, pv.y, pv.z, pv.vx, pv.vy, pv.vz, w.stats.splashRadius, reach, back);
  }

  setVfxOptions(o: Partial<VfxOptions>, persist = false): void {
    this.vfx.setOptions(o, persist);
  }

  onVfx(type: VfxEventType, cb: (detail: unknown) => void): () => void {
    const h = (e: Event) => cb((e as CustomEvent).detail);
    this.vfx.events.addEventListener(type, h);
    return () => this.vfx.events.removeEventListener(type, h);
  }

  private currentWeapon(): WeaponView | undefined {
    const me = this.net.me;
    return me ? this.net.weapon(me.weaponId) : undefined;
  }

  private syncWeapon(): void {
    const me = this.net.me;
    if (!me) return;
    const w = this.net.weapon(me.weaponId);
    if (!w || me.weaponId === this.equippedId) return;
    this.equippedId = me.weaponId;
    this.stats = w.stats;
    this.ammo = w.stats.magSize;
    this.reloadUntil = 0;
    this.weaponFx = this.vfx.profile({ name: w.name, stats: w.stats, prompt: w.prompt, key: w.id.toString() });
    this.vfx.emitWeapon(this.weaponFx);
    if (w.glbUrl) {
      const st = starterByUrl(w.glbUrl);
      this.glbUrl = null;
      void this.viewmodel.setGlb(w.glbUrl, w.stats.weaponClass, st ? st.muzzle : null).then(ok => {
        if (ok && this.equippedId === me.weaponId) this.glbUrl = w.glbUrl;
      });
    } else {
      this.glbUrl = null;
      this.viewmodel.setProcedural(w.stats.weaponClass);
    }
  }

  reload(): void {
    const now = performance.now();
    if (this.reloadUntil > now || this.ammo >= this.stats.magSize) return;
    this.reloadUntil = now + this.stats.reloadMs;
    void this.net.reload();
  }

  get reloading(): boolean {
    return this.reloadUntil > performance.now();
  }

  async fireOnce(): Promise<{ ok: boolean; reason: string }> {
    const me = this.net.me;
    if (!me || !me.alive || !this.map || !this.spawned) return { ok: false, reason: 'not alive' };
    const now = performance.now();
    if (this.reloadUntil > now) return { ok: false, reason: 'reloading' };
    if (this.reloadUntil !== 0 && this.reloadUntil <= now) {
      this.reloadUntil = 0;
      this.ammo = this.stats.magSize;
    }
    if (this.ammo <= 0) {
      this.reload();
      return { ok: false, reason: 'empty' };
    }
    const interval = fireIntervalMs(this.stats);
    if (now - this.lastFireAt < interval) return { ok: false, reason: 'cooldown' };
    this.lastFireAt = now;
    const eye = this.tmpEye;
    eye.x = this.move.pos.x;
    eye.y = this.move.pos.y + eyeHeight(this.move.crouch);
    eye.z = this.move.pos.z;
    const dir = yawPitchToDir(this.move.yaw, this.move.pitch, this.tmpDir);
    const w = this.stats;
    const seq = this.fireSeq++ >>> 0;
    const wall = this.map.world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, w.range);
    const maxDist = wall >= 0 ? wall : w.range;
    this.tmpRight.set(Math.cos(this.move.yaw), 0, -Math.sin(this.move.yaw));
    const mx = eye.x + this.tmpRight.x * 0.18 + dir.x * 0.4;
    const my = eye.y - 0.15 + dir.y * 0.4;
    const mz = eye.z + this.tmpRight.z * 0.18 + dir.z * 0.4;
    const fx = this.weaponFx ?? this.vfx.profile({ name: w.name, stats: w });
    this.vfx.viewmodelShot(fx, this.viewmodel.muzzlePoint(this.tmpMuzzle));
    this.vfx.muzzleWorld(fx, mx, my, mz, dir.x, dir.y, dir.z, true);
    if (w.fireMode === 'hitscan') {
      const r = this.rayHit;
      for (let i = 0; i < w.pellets; i++) {
        const pd = w.spreadDeg > 0 ? spreadDirection(dir, w.spreadDeg, seq, i, this.tmpPellet) : dir;
        const hit = this.map.world.raycastHit(eye.x, eye.y, eye.z, pd.x, pd.y, pd.z, w.range, r);
        const d = hit ? r.dist : w.range;
        this.vfx.tracer(fx, mx, my, mz, eye.x + pd.x * d, eye.y + pd.y * d, eye.z + pd.z * d, true);
        if (hit && i < 4) this.vfx.impact(fx, r.x, r.y, r.z, r.nx, r.ny, r.nz, r.surface, pd.x, pd.y, pd.z, 1, true);
      }
    }
    if (this.predictZombieHit(eye, dir, w.range)) this.predictedZombieHits++;
    this.viewmodel.fired();
    const kick = this.recoil.kick(w, seq, this.move.crouch);
    this.look(this.move.yaw + kick.yaw, this.move.pitch + kick.pitch);
    this.ammo--;
    if (this.ammo <= 0) this.reloadUntil = now + w.reloadMs;
    const res = await this.net.fire({
      seq,
      ox: eye.x,
      oy: eye.y,
      oz: eye.z,
      dx: dir.x,
      dy: dir.y,
      dz: dir.z,
      maxDist,
      viewDelayMs: Math.round(INTERP_DELAY_MS + Math.min(200, this.net.rtt / 2)),
    });
    this.lastFireResult = res.ok ? 'ok' : res.reason;
    if (!res.ok && /empty|reloading/.test(res.reason)) {
      this.ammo = 0;
      if (this.reloadUntil <= performance.now()) this.reloadUntil = performance.now() + w.reloadMs;
    }
    return res;
  }

  private simStep(): void {
    const map = this.map;
    if (!map) return;
    const f = this.frame;
    const k = this.keys;
    f.seq = ++this.seq;
    f.fwd = (this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0);
    f.strafe = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0);
    if (k.has('ArrowLeft')) this.look(this.move.yaw + 1.8 * SIM_DT, this.move.pitch);
    if (k.has('ArrowRight')) this.look(this.move.yaw - 1.8 * SIM_DT, this.move.pitch);
    f.jump = this.jumpQueued;
    this.jumpQueued = false;
    f.crouch = this.held('crouch');
    const wantSprint = this.held('sprint') && f.fwd > 0 && !f.crouch && !this.move.crouch;
    f.sprint = wantSprint && canSprint(this.stamina);
    f.yaw = this.move.yaw;
    f.pitch = this.move.pitch;
    f.dt = SIM_DT;
    if (this.teleportPending) {
      const to = this.teleportPending.to;
      this.move.pos.x = to.pos[0];
      this.move.pos.y = to.pos[1];
      this.move.pos.z = to.pos[2];
      this.move.vy = 0;
      this.move.grounded = true;
      this.look(to.yaw, 0);
      f.yaw = this.move.yaw;
      this.teleportPending = null;
      this.history.clear();
      this.sendPose();
      this.teleportCooldown = 1.0;
      return;
    }
    const jumping = f.jump && this.move.grounded && !this.move.crouch;
    stepMove(this.move, f, map.world, this.stats.moveMult);
    if (jumping) spendJump(this.stamina);
    const moved = Math.hypot(this.move.pos.x - this.lastPosX, this.move.pos.z - this.lastPosZ);
    this.lastPosX = this.move.pos.x;
    this.lastPosZ = this.move.pos.z;
    const speed = moved / SIM_DT;
    if (speed < 20) this.maxSpeedSeen = Math.max(this.maxSpeedSeen, speed);
    this.sprinting = f.sprint && speed > 0.5;
    stepStamina(this.stamina, this.sprinting, SIM_DT);
    this.history.push(f, this.move.pos);
    this.teleportCooldown = Math.max(0, this.teleportCooldown - SIM_DT);
    if (this.teleportCooldown <= 0 && this.manifest) {
      this.tmpV.set(this.move.pos.x, this.move.pos.y + 0.5, this.move.pos.z);
      for (const t of this.manifest.teleports) {
        if (pointInBox(this.tmpV, t.from)) {
          this.sendPose();
          this.teleportPending = t;
          break;
        }
      }
    }
  }

  private sendPose(): void {
    const flags = (this.move.crouch ? POSE_FLAG_CROUCH : 0) | (this.move.grounded ? POSE_FLAG_GROUNDED : 0) | (this.sprinting ? POSE_FLAG_SPRINT : 0);
    this.net.sendPose(this.seq >>> 0, this.move.pos.x, this.move.pos.y, this.move.pos.z, this.move.yaw, this.move.pitch, flags);
  }

  remoteStates(): RemoteState[] {
    const out: RemoteState[] = [];
    const tRender = this.net.clock.toServer(performance.now()) - INTERP_DELAY_MS;
    for (const p of this.net.matchPlayers()) {
      if (p.id === this.net.localId) continue;
      const buf = this.net.remotes.get(p.id);
      const s = this.snap;
      const ok = buf ? buf.sample(tRender, s) : false;
      const av = this.avatars.get(p.id);
      out.push({
        id: p.id,
        name: p.name,
        alive: p.alive,
        hp: p.hp,
        kills: p.kills,
        deaths: p.deaths,
        pos: ok ? { x: s.x, y: s.y, z: s.z } : { x: NaN, y: NaN, z: NaN },
        crouch: ok ? (s.flags & POSE_FLAG_CROUCH) !== 0 : false,
        weaponId: p.weaponId.toString(),
        weaponGlb: av?.weaponUrl ?? '',
        characterGlb: av?.characterUrl ?? '',
      });
    }
    return out;
  }

  zombieStates(): ZombieState[] {
    const out: ZombieState[] = [];
    const pos = new Map(this.horde.positions.map(p => [p.id, p]));
    for (const z of this.net.matchZombies()) {
      const p = pos.get(z.id);
      const zp = p ? { x: p.x, y: p.y, z: p.z } : { x: z.x, y: z.y, z: z.z };
      out.push({ id: z.id, hp: z.hp, maxHp: z.maxHp, state: z.state, pos: zp, dead: z.state === ZOMBIE_STATE_DEAD, visible: this.canSee(zp.x, zp.y + 1.15, zp.z) });
    }
    return out;
  }

  private predictZombieHit(eye: V3, dir: V3, range: number): boolean {
    if (!this.map) return false;
    const wall = this.map.world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, range);
    const far = wall >= 0 ? wall : range;
    for (const p of this.horde.positions) {
      if (p.dead) continue;
      const h = hitPlayer(eye, dir, far, p.x, p.y, p.z, false);
      if (h) return true;
    }
    return false;
  }

  canSee(x: number, y: number, z: number): boolean {
    if (!this.map) return false;
    const ex = this.move.pos.x;
    const ey = this.move.pos.y + eyeHeight(this.move.crouch);
    const ez = this.move.pos.z;
    const d = Math.hypot(x - ex, y - ey, z - ez);
    if (d < 1e-3) return true;
    const t = this.map.world.raycast(ex, ey, ez, (x - ex) / d, (y - ey) / d, (z - ez) / d, d);
    return t < 0 || t >= d - 0.3;
  }

  aimAtZombie(id: string, zone: 'head' | 'body'): boolean {
    const z = this.zombieStates().find(q => q.id === id && !q.dead);
    if (!z) return false;
    const ty = z.pos.y + (zone === 'head' ? 1.62 : 1.15);
    const ex = this.move.pos.x;
    const ey = this.move.pos.y + eyeHeight(this.move.crouch);
    const ez = this.move.pos.z;
    const dx = z.pos.x - ex;
    const dy = ty - ey;
    const dz = z.pos.z - ez;
    this.recoil.reset();
    this.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
    return true;
  }

  waveText(): string {
    const w = this.net.wave;
    if (!w || (w.wave === 0 && w.phase !== WAVE_PHASE_INTERMISSION)) return '';
    if (w.phase === WAVE_PHASE_ACTIVE) return `WAVE ${w.wave}  ZOMBIES ${w.toSpawn + w.alive}`;
    if (w.phase === WAVE_PHASE_INTERMISSION) {
      const left = Math.max(0, (w.phaseEndsAtMs - this.net.clock.toServer(performance.now())) / 1000);
      return `WAVE ${w.wave + 1} IN ${Math.ceil(left)}`;
    }
    return '';
  }

  aimAt(id: string, zone: 'head' | 'body'): boolean {
    const r = this.remoteStates().find(p => p.id === id);
    if (!r || !Number.isFinite(r.pos.x)) return false;
    const ty = r.pos.y + (zone === 'head' ? headCenterY(r.crouch) : 1.05);
    const ex = this.move.pos.x;
    const ey = this.move.pos.y + eyeHeight(this.move.crouch);
    const ez = this.move.pos.z;
    const dx = r.pos.x - ex;
    const dy = ty - ey;
    const dz = r.pos.z - ez;
    this.recoil.reset();
    this.look(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)));
    return true;
  }

  private updateRemotes(): void {
    const tRender = this.net.clock.toServer(performance.now()) - INTERP_DELAY_MS;
    const seen = new Set<string>();
    for (const p of this.net.matchPlayers()) {
      if (p.id === this.net.localId) continue;
      seen.add(p.id);
      let a = this.avatars.get(p.id);
      if (!a) {
        a = new Avatar(p.id);
        this.avatars.set(p.id, a);
        this.scene.add(a.group);
      }
      a.setName(p.name);
      const w = this.net.weapon(p.weaponId);
      a.setWeapon(w?.glbUrl ?? '', w?.stats.weaponClass ?? null);
      a.setCharacter(p.characterUrl);
      const buf = this.net.remotes.get(p.id);
      if (buf && buf.sample(tRender, this.snap)) a.apply(this.snap, p.alive);
      else a.group.visible = false;
    }
    for (const [id, a] of this.avatars) {
      if (!seen.has(id)) {
        a.dispose(this.scene);
        this.avatars.delete(id);
      }
    }
  }

  private updateProjectiles(frameDt: number): void {
    const now = performance.now();
    let i = 0;
    for (const p of this.net.projectiles.values()) {
      if (i >= this.vfx.maxProjectiles) break;
      const fx = this.profileOf(p.weaponId);
      if (!fx) continue;
      const dt = Math.min(0.15, (now - p.recvMs) / 1000);
      this.vfx.projectile(i, fx, p.x + p.vx * dt, p.y + p.vy * dt, p.z + p.vz * dt, p.vx, p.vy, p.vz, frameDt, Number(p.id % 997n) / 997);
      i++;
    }
    this.vfx.finishProjectiles(i);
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
    let sum = 0;
    for (const v of arr) sum += v;
    const avg = sum / n;
    const pick = (q: number) => arr[Math.min(n - 1, Math.max(0, Math.floor(q * (n - 1))))]!;
    return { avgMs: avg, p5Ms: pick(0.05), p95Ms: pick(0.95), fps: avg > 0 ? 1000 / avg : 0, samples: n };
  }

  scoreRows(): ScoreRow[] {
    return this.net.matchPlayers().map(p => ({ name: p.name, kills: p.kills, deaths: p.deaths, zombieKills: p.zombieKills, score: p.score, local: p.id === this.net.localId, alive: p.alive }));
  }

  start(): void {
    this.lastT = performance.now();
    const loop = (t: number) => {
      if (this.abort.signal.aborted) return;
      this.raf = requestAnimationFrame(loop);
      this.tick(t);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private tick(t: number): void {
    const rawMs = t - this.lastT;
    this.lastT = t;
    if (rawMs > 0) {
      this.recordFrame(rawMs);
      if (this.map) this.adaptScale(rawMs);
    }
    const dt = Math.min(0.1, Math.max(0, rawMs / 1000));
    this.time += dt;
    this.syncWeapon();
    const me = this.net.me;
    const active = !!this.map && !!me && me.alive && this.spawned && me.matchId !== 0;
    if (active) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= SIM_DT && steps < 6) {
        this.simStep();
        this.acc -= SIM_DT;
        steps++;
      }
      if (steps === 6) this.acc = 0;
      this.sendAcc += dt;
      if (this.sendAcc >= 1 / POSE_SEND_HZ) {
        this.sendAcc = 0;
        this.sendPose();
      }
      if (this.reloadUntil !== 0 && this.reloadUntil <= performance.now()) {
        this.reloadUntil = 0;
        this.ammo = this.stats.magSize;
      }
      const back = this.recoil.recover(this.stats, dt);
      if (back.pitch !== 0 || back.yaw !== 0) this.look(this.move.yaw + back.yaw, this.move.pitch + back.pitch);
      if (this.triggerPulled || (this.triggerHeld && this.stats.auto)) {
        this.triggerPulled = false;
        void this.fireOnce();
      }
    } else {
      this.acc = 0;
      this.triggerPulled = false;
    }
    const targetEye = this.move.pos.y + eyeHeight(this.move.crouch);
    this.eyeY += (targetEye - this.eyeY) * Math.min(1, dt * 14);
    if (Math.abs(targetEye - this.eyeY) > 1.5) this.eyeY = targetEye;
    this.camera.position.set(this.move.pos.x, this.eyeY, this.move.pos.z);
    this.camera.rotation.set(this.move.pitch, this.move.yaw, 0);
    if (this.map?.sky) this.map.sky.position.copy(this.camera.position);
    this.updateRemotes();
    this.updateProjectiles(dt);
    this.horde.update(this.net.matchZombies(), this.net.clock.toServer(performance.now()), dt, this.camera);
    this.vfx.update(dt, this.camera);
    this.crates.update(dt);
    const moving = active && (this.held('forward') || this.held('back') || this.held('left') || this.held('right')) ? 1 : 0;
    this.viewmodel.update(dt, moving);
    if (me) {
      this.hud.setHp(me.alive ? me.hp : 0);
      this.hud.setStamina(this.stamina.value / STAMINA_MAX, this.stamina.exhausted);
      this.hud.setKills(me.kills);
      const w = this.currentWeapon();
      this.hud.setAmmo(this.ammo, this.stats.magSize, this.reloading, w?.name ?? this.stats.name);
      if (!me.alive && me.matchId !== 0) {
        const left = Math.max(0, (me.respawnAtMs - this.net.clock.toServer(performance.now())) / 1000);
        this.hud.setDeath(true, `respawn in ${left.toFixed(1)} s`);
      } else {
        this.hud.setDeath(false, '');
      }
    }
    this.boardAcc += dt;
    if (this.boardAcc > 0.2) {
      this.boardAcc = 0;
      this.hud.setBoard(this.scoreRows());
      this.hud.setWave(this.waveText());
      this.hud.setNet(`${Math.round(this.net.rtt)} MS  ${this.fps} FPS`);
    }
    this.hud.update(dt, performance.now());
    this.render();
  }

  private render(): void {
    const r = this.renderer;
    r.info.autoReset = false;
    r.info.reset();
    this.vfx.applyShake(this.camera);
    if (this.map) {
      if (this.post) this.post.render(this.time, this.hud.flash);
      else {
        r.setRenderTarget(null);
        r.render(this.scene, this.camera);
      }
      const prevAuto = r.autoClear;
      const prevTm = r.toneMapping;
      r.autoClear = false;
      r.toneMapping = NoToneMapping;
      r.clearDepth();
      if (this.net.me?.alive) r.render(this.viewmodel.scene, this.viewmodel.camera);
      r.autoClear = prevAuto;
      r.toneMapping = prevTm;
    } else {
      r.setClearColor(0x0b0d12, 1);
      r.clear();
    }
  }

  dispose(): void {
    this.abort.abort();
    cancelAnimationFrame(this.raf);
    if (this.locked) document.exitPointerLock();
    this.viewmodel.dispose();
    this.post?.dispose();
    this.map?.dispose();
    for (const a of this.avatars.values()) a.dispose(this.scene);
    this.avatars.clear();
    this.horde.dispose(this.scene);
    this.crates.dispose();
    this.vfx.dispose();
    this.scene.remove(this.camera);
    this.camera.children.length = 0;
  }
}
