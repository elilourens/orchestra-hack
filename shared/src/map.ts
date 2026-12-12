import type { Box } from './hit.ts';
import type { NavData } from './nav.ts';

export type Vec3T = [number, number, number];

export interface Spawn {
  pos: Vec3T;
  yaw: number;
  team: string;
}

export interface CollisionSpec {
  source: 'render' | 'node' | 'glb';
  node?: string;
  glb?: string;
  excludePrefixes: string[];
  excludePattern?: string;
  colliderFlag?: string;
  hideColliders: boolean;
}

export interface Teleport {
  id: string;
  from: Box;
  to: { pos: Vec3T; yaw: number };
}

export interface LightmapSpec {
  holderPrefix: string;
  decodeK: number;
  intensity: number;
  keyFrom: 'room' | 'userData';
  userDataKey?: string;
  defaultKey: string;
  roomKeys: Record<string, string>;
}

export interface LightingSpec {
  exposure: number;
  toneMapping: 'agx' | 'aces' | 'neutral' | 'none';
  ambient: { sky: string; ground: string; intensity: number };
  sun?: { color: string; intensity: number; dir: Vec3T };
  lightmap?: LightmapSpec;
  envIntensity: number;
  flashlight?: { color: string; intensity: number; angle: number; distance: number };
  background: string;
}

export interface FogSpec {
  type: 'none' | 'exp2' | 'linear';
  color: string;
  density: number;
  near: number;
  far: number;
}

export interface PostSpec {
  bloom: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  grade: 'none' | 'warm' | 'horror';
  vignette: number;
  grain: number;
  saturation: number;
  contrast: number;
}

export interface DressingRef {
  source: 'blendkit';
  manifestUrl: string;
  items: { assetId: string; pos: Vec3T; yaw: number; scale: number }[];
}

export interface MapManifest {
  id: string;
  name: string;
  glb: string;
  spawns: Spawn[];
  collision: CollisionSpec;
  teleports: Teleport[];
  lighting: LightingSpec;
  fog: FogSpec;
  post: PostSpec;
  bounds: Box;
  killZ: number;
  occluders: Box[];
  dressing: DressingRef[];
  hidePrefixes: string[];
  camera: { near: number; far: number; fov: number };
  zombieSpawns: Vec3T[];
}

export interface ServerMap {
  id: string;
  name: string;
  spawns: Spawn[];
  teleports: Teleport[];
  bounds: Box;
  killZ: number;
  occluders: Box[];
  zombieSpawns: Vec3T[];
  nav: NavData | null;
}

export type ValidationResult = { ok: true; manifest: MapManifest } | { ok: false; errors: string[] };

type Obj = Record<string, unknown>;

const ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

class Checker {
  errors: string[] = [];

  fail(path: string, msg: string): void {
    this.errors.push(`${path}: ${msg}`);
  }

  obj(v: unknown, path: string): Obj {
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Obj;
    this.fail(path, 'expected object');
    return {};
  }

  optObj(v: unknown, path: string): Obj | undefined {
    if (v === undefined) return undefined;
    return this.obj(v, path);
  }

  str(v: unknown, path: string, fallback = ''): string {
    if (typeof v === 'string' && v.length > 0) return v;
    this.fail(path, 'expected non-empty string');
    return fallback;
  }

  optStr(v: unknown, path: string): string | undefined {
    if (v === undefined) return undefined;
    return this.str(v, path);
  }

  num(v: unknown, path: string, fallback = 0, min = -Infinity, max = Infinity): number {
    if (typeof v === 'number' && Number.isFinite(v)) {
      if (v < min || v > max) {
        this.fail(path, `out of range [${min}, ${max}]`);
        return Math.min(max, Math.max(min, v));
      }
      return v;
    }
    this.fail(path, 'expected finite number');
    return fallback;
  }

  numOr(v: unknown, path: string, fallback: number, min = -Infinity, max = Infinity): number {
    if (v === undefined) return fallback;
    return this.num(v, path, fallback, min, max);
  }

  bool(v: unknown, path: string, fallback: boolean): boolean {
    if (v === undefined) return fallback;
    if (typeof v === 'boolean') return v;
    this.fail(path, 'expected boolean');
    return fallback;
  }

  color(v: unknown, path: string, fallback: string): string {
    if (v === undefined) return fallback;
    if (typeof v === 'string' && COLOR_RE.test(v)) return v.toLowerCase();
    this.fail(path, 'expected #rrggbb colour');
    return fallback;
  }

  vec3(v: unknown, path: string): Vec3T {
    if (Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && Number.isFinite(n))) {
      return [v[0] as number, v[1] as number, v[2] as number];
    }
    this.fail(path, 'expected [x, y, z]');
    return [0, 0, 0];
  }

  box(v: unknown, path: string): Box {
    const o = this.obj(v, path);
    const min = this.vec3(o.min, `${path}.min`);
    const max = this.vec3(o.max, `${path}.max`);
    if (min[0] > max[0] || min[1] > max[1] || min[2] > max[2]) this.fail(path, 'min must be <= max');
    return { min, max };
  }

  arr(v: unknown, path: string): unknown[] {
    if (Array.isArray(v)) return v;
    this.fail(path, 'expected array');
    return [];
  }

  optArr(v: unknown, path: string): unknown[] {
    if (v === undefined) return [];
    return this.arr(v, path);
  }

  oneOf<T extends string>(v: unknown, path: string, options: readonly T[], fallback: T): T {
    if (v === undefined) return fallback;
    if (typeof v === 'string' && (options as readonly string[]).includes(v)) return v as T;
    this.fail(path, `expected one of ${options.join(', ')}`);
    return fallback;
  }

  strList(v: unknown, path: string): string[] {
    return this.optArr(v, path).map((s, i) => this.str(s, `${path}[${i}]`));
  }
}

function isSafeRelPath(p: string): boolean {
  return !p.startsWith('/') && !p.includes('..') && !p.includes('\\') && !/^[a-z]+:/i.test(p);
}

export function validateMapManifest(input: unknown): ValidationResult {
  const c = new Checker();
  const o = c.obj(input, 'map');
  const id = c.str(o.id, 'id');
  if (id && !ID_RE.test(id)) c.fail('id', 'must be lowercase letters, digits and dashes');
  const name = c.str(o.name, 'name');
  const glb = c.str(o.glb, 'glb');
  if (glb && (!isSafeRelPath(glb) || !glb.endsWith('.glb'))) c.fail('glb', 'must be a relative .glb path inside the map folder');

  const spawns = c.arr(o.spawns, 'spawns').map((s, i) => {
    const so = c.obj(s, `spawns[${i}]`);
    return {
      pos: c.vec3(so.pos, `spawns[${i}].pos`),
      yaw: c.num(so.yaw, `spawns[${i}].yaw`, 0, -10, 10),
      team: typeof so.team === 'string' && so.team.length > 0 ? so.team : 'ffa',
    };
  });
  if (spawns.length < 2) c.fail('spawns', 'need at least 2 spawns');

  const co = c.obj(o.collision, 'collision');
  const source = c.oneOf(co.source, 'collision.source', ['render', 'node', 'glb'] as const, 'render');
  const collision: CollisionSpec = {
    source,
    excludePrefixes: c.strList(co.excludePrefixes, 'collision.excludePrefixes'),
    hideColliders: c.bool(co.hideColliders, 'collision.hideColliders', true),
  };
  const node = c.optStr(co.node, 'collision.node');
  if (node !== undefined) collision.node = node;
  const cglb = c.optStr(co.glb, 'collision.glb');
  if (cglb !== undefined) {
    if (!isSafeRelPath(cglb)) c.fail('collision.glb', 'must be a relative path');
    collision.glb = cglb;
  }
  const pattern = c.optStr(co.excludePattern, 'collision.excludePattern');
  if (pattern !== undefined) {
    try {
      new RegExp(pattern);
      collision.excludePattern = pattern;
    } catch {
      c.fail('collision.excludePattern', 'invalid regular expression');
    }
  }
  const flag = c.optStr(co.colliderFlag, 'collision.colliderFlag');
  if (flag !== undefined) collision.colliderFlag = flag;
  if (source === 'node' && !collision.node) c.fail('collision.node', 'required when source is node');
  if (source === 'glb' && !collision.glb) c.fail('collision.glb', 'required when source is glb');

  const teleports = c.optArr(o.teleports, 'teleports').map((t, i) => {
    const to = c.obj(t, `teleports[${i}]`);
    const dest = c.obj(to.to, `teleports[${i}].to`);
    return {
      id: c.str(to.id, `teleports[${i}].id`, `tp${i}`),
      from: c.box(to.from, `teleports[${i}].from`),
      to: { pos: c.vec3(dest.pos, `teleports[${i}].to.pos`), yaw: c.num(dest.yaw, `teleports[${i}].to.yaw`, 0, -10, 10) },
    };
  });

  const lo = c.obj(o.lighting, 'lighting');
  const amb = c.obj(lo.ambient, 'lighting.ambient');
  const lighting: LightingSpec = {
    exposure: c.numOr(lo.exposure, 'lighting.exposure', 1, 0.05, 8),
    toneMapping: c.oneOf(lo.toneMapping, 'lighting.toneMapping', ['agx', 'aces', 'neutral', 'none'] as const, 'agx'),
    ambient: {
      sky: c.color(amb.sky, 'lighting.ambient.sky', '#ffffff'),
      ground: c.color(amb.ground, 'lighting.ambient.ground', '#444444'),
      intensity: c.numOr(amb.intensity, 'lighting.ambient.intensity', 1, 0, 20),
    },
    envIntensity: c.numOr(lo.envIntensity, 'lighting.envIntensity', 1, 0, 10),
    background: c.color(lo.background, 'lighting.background', '#101010'),
  };
  const sun = c.optObj(lo.sun, 'lighting.sun');
  if (sun) {
    lighting.sun = {
      color: c.color(sun.color, 'lighting.sun.color', '#ffffff'),
      intensity: c.numOr(sun.intensity, 'lighting.sun.intensity', 1, 0, 50),
      dir: c.vec3(sun.dir, 'lighting.sun.dir'),
    };
  }
  const lm = c.optObj(lo.lightmap, 'lighting.lightmap');
  if (lm) {
    const roomKeys: Record<string, string> = {};
    const rk = c.optObj(lm.roomKeys, 'lighting.lightmap.roomKeys') ?? {};
    for (const [k, v] of Object.entries(rk)) roomKeys[k] = c.str(v, `lighting.lightmap.roomKeys.${k}`);
    const spec: LightmapSpec = {
      holderPrefix: c.str(lm.holderPrefix, 'lighting.lightmap.holderPrefix', 'LMHOLD_'),
      decodeK: c.numOr(lm.decodeK, 'lighting.lightmap.decodeK', 0, 0, 16),
      intensity: c.numOr(lm.intensity, 'lighting.lightmap.intensity', 1, 0, 50),
      keyFrom: c.oneOf(lm.keyFrom, 'lighting.lightmap.keyFrom', ['room', 'userData'] as const, 'room'),
      defaultKey: c.str(lm.defaultKey, 'lighting.lightmap.defaultKey', 'INT'),
      roomKeys,
    };
    const udk = c.optStr(lm.userDataKey, 'lighting.lightmap.userDataKey');
    if (udk !== undefined) spec.userDataKey = udk;
    lighting.lightmap = spec;
  }
  const fl = c.optObj(lo.flashlight, 'lighting.flashlight');
  if (fl) {
    lighting.flashlight = {
      color: c.color(fl.color, 'lighting.flashlight.color', '#fff0d0'),
      intensity: c.numOr(fl.intensity, 'lighting.flashlight.intensity', 20, 0, 500),
      angle: c.numOr(fl.angle, 'lighting.flashlight.angle', 0.4, 0.05, 1.5),
      distance: c.numOr(fl.distance, 'lighting.flashlight.distance', 25, 1, 200),
    };
  }

  const fo = c.obj(o.fog, 'fog');
  const fog: FogSpec = {
    type: c.oneOf(fo.type, 'fog.type', ['none', 'exp2', 'linear'] as const, 'none'),
    color: c.color(fo.color, 'fog.color', '#000000'),
    density: c.numOr(fo.density, 'fog.density', 0, 0, 1),
    near: c.numOr(fo.near, 'fog.near', 1, 0, 10000),
    far: c.numOr(fo.far, 'fog.far', 100, 0, 10000),
  };

  const po = c.obj(o.post, 'post');
  const post: PostSpec = {
    bloom: c.bool(po.bloom, 'post.bloom', false),
    bloomStrength: c.numOr(po.bloomStrength, 'post.bloomStrength', 0.4, 0, 5),
    bloomRadius: c.numOr(po.bloomRadius, 'post.bloomRadius', 0.5, 0, 2),
    bloomThreshold: c.numOr(po.bloomThreshold, 'post.bloomThreshold', 0.9, 0, 10),
    grade: c.oneOf(po.grade, 'post.grade', ['none', 'warm', 'horror'] as const, 'none'),
    vignette: c.numOr(po.vignette, 'post.vignette', 0, 0, 1),
    grain: c.numOr(po.grain, 'post.grain', 0, 0, 1),
    saturation: c.numOr(po.saturation, 'post.saturation', 1, 0, 3),
    contrast: c.numOr(po.contrast, 'post.contrast', 1, 0, 3),
  };

  const bounds = c.box(o.bounds, 'bounds');
  const killZ = c.num(o.killZ, 'killZ', -50, -10000, 10000);
  if (killZ >= bounds.max[1]) c.fail('killZ', 'must be below the top of the bounds');
  for (let i = 0; i < spawns.length; i++) {
    const s = spawns[i]!;
    const p = { x: s.pos[0], y: s.pos[1], z: s.pos[2] };
    if (p.x < bounds.min[0] || p.x > bounds.max[0] || p.y < bounds.min[1] || p.y > bounds.max[1] || p.z < bounds.min[2] || p.z > bounds.max[2]) {
      c.fail(`spawns[${i}]`, 'outside bounds');
    }
    if (p.y <= killZ) c.fail(`spawns[${i}]`, 'below killZ');
  }
  const occluders = c.optArr(o.occluders, 'occluders').map((b, i) => c.box(b, `occluders[${i}]`));
  const zombieSpawns = c.optArr(o.zombieSpawns, 'zombieSpawns').map((v, i) => c.vec3(v, `zombieSpawns[${i}]`));
  for (let i = 0; i < zombieSpawns.length; i++) {
    const p = zombieSpawns[i]!;
    if (p[0] < bounds.min[0] || p[0] > bounds.max[0] || p[1] < bounds.min[1] || p[1] > bounds.max[1] || p[2] < bounds.min[2] || p[2] > bounds.max[2]) {
      c.fail(`zombieSpawns[${i}]`, 'outside bounds');
    }
  }

  const dressing = c.optArr(o.dressing, 'dressing').map((d, i) => {
    const dobj = c.obj(d, `dressing[${i}]`);
    const src = c.oneOf(dobj.source, `dressing[${i}].source`, ['blendkit'] as const, 'blendkit');
    const url = c.str(dobj.manifestUrl, `dressing[${i}].manifestUrl`);
    if (url && !/^https:\/\//.test(url) && !isSafeRelPath(url)) c.fail(`dressing[${i}].manifestUrl`, 'must be https or a relative path');
    const items = c.optArr(dobj.items, `dressing[${i}].items`).map((it, j) => {
      const io = c.obj(it, `dressing[${i}].items[${j}]`);
      return {
        assetId: c.str(io.assetId, `dressing[${i}].items[${j}].assetId`),
        pos: c.vec3(io.pos, `dressing[${i}].items[${j}].pos`),
        yaw: c.numOr(io.yaw, `dressing[${i}].items[${j}].yaw`, 0, -10, 10),
        scale: c.numOr(io.scale, `dressing[${i}].items[${j}].scale`, 1, 0.01, 100),
      };
    });
    return { source: src, manifestUrl: url, items };
  });

  const cam = c.optObj(o.camera, 'camera') ?? {};
  const camera = {
    near: c.numOr(cam.near, 'camera.near', 0.05, 0.001, 10),
    far: c.numOr(cam.far, 'camera.far', 400, 10, 100000),
    fov: c.numOr(cam.fov, 'camera.fov', 75, 30, 120),
  };

  if (c.errors.length > 0) return { ok: false, errors: c.errors };
  return {
    ok: true,
    manifest: {
      id,
      name,
      glb,
      spawns,
      collision,
      teleports,
      lighting,
      fog,
      post,
      bounds,
      killZ,
      occluders,
      dressing,
      hidePrefixes: c.strList(o.hidePrefixes, 'hidePrefixes'),
      camera,
      zombieSpawns,
    },
  };
}

export function toServerMap(m: MapManifest, nav: NavData | null = null): ServerMap {
  return {
    id: m.id,
    name: m.name,
    spawns: m.spawns,
    teleports: m.teleports,
    bounds: m.bounds,
    killZ: m.killZ,
    occluders: m.occluders,
    zombieSpawns: m.zombieSpawns,
    nav,
  };
}

export function inBounds(m: Pick<ServerMap, 'bounds' | 'killZ'>, x: number, y: number, z: number): boolean {
  const b = m.bounds;
  if (y < m.killZ) return false;
  return x >= b.min[0] && x <= b.max[0] && y >= b.min[1] && y <= b.max[1] && z >= b.min[2] && z <= b.max[2];
}

export function pickSpawn(m: Pick<ServerMap, 'spawns'>, others: readonly { x: number; z: number }[], salt: number): Spawn {
  const spawns = m.spawns;
  if (spawns.length === 0) return { pos: [0, 0, 0], yaw: 0, team: 'ffa' };
  if (others.length === 0) return spawns[Math.abs(salt) % spawns.length]!;
  let best = spawns[0]!;
  let bestScore = -Infinity;
  for (let i = 0; i < spawns.length; i++) {
    const s = spawns[i]!;
    let nearest = Infinity;
    for (const p of others) nearest = Math.min(nearest, Math.hypot(p.x - s.pos[0], p.z - s.pos[2]));
    const jitter = ((i * 7 + salt * 13) % 5) * 0.01;
    const score = nearest + jitter;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}
