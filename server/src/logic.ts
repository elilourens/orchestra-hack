import {
  CROUCH_SPEED,
  STAMINA_DRAIN_PER_S,
  STAMINA_MAX,
  STAMINA_REGEN_DELAY_MS,
  STAMINA_REGEN_PER_S,
  STAMINA_SERVER_SLACK,
  WALK_SPEED,
  FIRE_RATE_TOLERANCE,
  GRAVITY,
  HIT_ZONE_HEAD,
  JUMP_SPEED,
  MAX_COORD,
  MAX_HP,
  MAX_MOVE_MULT,
  MAX_ORIGIN_OFFSET,
  MAX_REWIND_MS,
  OCCLUDER_SHRINK,
  PROJECTILE_RADIUS,
  SPEED_TOLERANCE,
  SPRINT_SPEED,
  TELEPORT_SLACK,
  eyeHeight,
  fireIntervalMs,
  hitDamage,
  hitPlayer,
  inBounds,
  normalize,
  samplePose,
  segmentBlocked,
  splashDamage,
  spreadDirection,
  cellKey,
  type Box,
  type NavGrid,
  type PoseSample,
  type ServerMap,
  type Teleport,
  type V3,
  type WeaponStats,
} from '@oh/shared';

export interface Pos {
  x: number;
  y: number;
  z: number;
}

export type MoveVerdict = 'ok' | 'teleport' | 'too_fast' | 'out_of_bounds' | 'bad';

export function finiteCoords(...v: number[]): boolean {
  for (const n of v) if (!Number.isFinite(n) || Math.abs(n) > MAX_COORD) return false;
  return true;
}

export function maxHorizontalStep(dtSec: number): number {
  return SPRINT_SPEED * MAX_MOVE_MULT * dtSec * SPEED_TOLERANCE + 0.35;
}

function nearBox(p: Pos, b: Box, slack: number): boolean {
  return (
    p.x >= b.min[0] - slack &&
    p.x <= b.max[0] + slack &&
    p.y >= b.min[1] - slack &&
    p.y <= b.max[1] + slack &&
    p.z >= b.min[2] - slack &&
    p.z <= b.max[2] + slack
  );
}

export function teleportMatch(prev: Pos, next: Pos, teleports: readonly Teleport[]): Teleport | null {
  for (const tp of teleports) {
    if (!nearBox(prev, tp.from, TELEPORT_SLACK)) continue;
    const d = Math.hypot(next.x - tp.to.pos[0], next.y - tp.to.pos[1], next.z - tp.to.pos[2]);
    if (d <= TELEPORT_SLACK) return tp;
  }
  return null;
}

export function checkMove(map: Pick<ServerMap, 'bounds' | 'killZ' | 'teleports'>, prev: Pos, next: Pos, dtMs: number): MoveVerdict {
  if (!finiteCoords(next.x, next.y, next.z)) return 'bad';
  if (!inBounds(map, next.x, next.y, next.z)) return 'out_of_bounds';
  const dt = Math.min(Math.max(dtMs, 0), 1000) / 1000;
  const horiz = Math.hypot(next.x - prev.x, next.z - prev.z);
  const up = next.y - prev.y;
  const down = prev.y - next.y;
  const maxUp = (JUMP_SPEED * dt + 0.5 * GRAVITY * 0.1) * SPEED_TOLERANCE + 0.6;
  const maxDown = 30 * dt + 1.5;
  if (horiz <= maxHorizontalStep(dt) && up <= maxUp && down <= maxDown) return 'ok';
  if (teleportMatch(prev, next, map.teleports)) return 'teleport';
  return 'too_fast';
}

export interface FireState {
  alive: boolean;
  inMatch: boolean;
  ammo: number;
  reloading: boolean;
  lastFireMs: number;
  nowMs: number;
}

export type FireVerdict = 'ok' | 'dead' | 'no_match' | 'empty' | 'reloading' | 'too_soon' | 'bad_origin' | 'bad_dir';

export function validateFire(s: FireState, w: Pick<WeaponStats, 'rpm'>, origin: Pos, eye: Pos, dir: V3): FireVerdict {
  if (!s.inMatch) return 'no_match';
  if (!s.alive) return 'dead';
  if (s.reloading) return 'reloading';
  if (s.ammo <= 0) return 'empty';
  if (s.nowMs - s.lastFireMs < fireIntervalMs(w) * FIRE_RATE_TOLERANCE) return 'too_soon';
  if (!finiteCoords(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z)) return 'bad_origin';
  if (Math.hypot(origin.x - eye.x, origin.y - eye.y, origin.z - eye.z) > MAX_ORIGIN_OFFSET) return 'bad_origin';
  if (!normalize(dir)) return 'bad_dir';
  return 'ok';
}

export function eyeOf(p: Pos, crouch: boolean): Pos {
  return { x: p.x, y: p.y + eyeHeight(crouch), z: p.z };
}

export const MIN_REWIND_MS = 40;

export function rewindTime(nowMs: number, viewDelayMs: number): number {
  const d = Math.min(Math.max(Number.isFinite(viewDelayMs) ? viewDelayMs : 0, MIN_REWIND_MS), MAX_REWIND_MS);
  return nowMs - d;
}

export function shotSeed(identityHex: string, shotsFired: number): number {
  let h = 2166136261;
  for (let i = 0; i < identityHex.length; i++) h = Math.imul(h ^ identityHex.charCodeAt(i), 16777619) >>> 0;
  return (Math.imul(h ^ (shotsFired >>> 0), 2654435761) >>> 0) & 0x7fffffff;
}

export const SWEEP_HEIGHTS = [0.55, 1.1] as const;

export function sweepBlocked(map: Pick<ServerMap, 'occluders'>, prev: Pos, next: Pos): boolean {
  const dx = next.x - prev.x;
  const dz = next.z - prev.z;
  for (const h of SWEEP_HEIGHTS) {
    const o = { x: prev.x, y: prev.y + h, z: prev.z };
    const d = { x: dx, y: next.y - prev.y, z: dz };
    const len = Math.hypot(d.x, d.y, d.z);
    if (len < 1e-4) return false;
    d.x /= len;
    d.y /= len;
    d.z /= len;
    if (segmentBlocked(o, d, len, map.occluders, OCCLUDER_SHRINK)) return true;
  }
  return false;
}

export const MAX_ELEVATED_MS = 1500;
export const MAX_FLOOR_CLEARANCE = 2.4;

export function trackElevation(nav: NavGrid | null, p: Pos, elevatedMs: number, dtMs: number): number {
  if (!nav) return 0;
  const cx = Math.round(p.x / nav.cell);
  const cz = Math.round(p.z / nav.cell);
  let floor = -Infinity;
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      const list = nav.index.get(cellKey(cx + dx, cz + dz));
      if (!list) continue;
      for (const i of list) {
        const y = nav.y[i]!;
        if (y <= p.y + 0.3 && y > floor) floor = y;
      }
    }
  }
  if (floor === -Infinity) return 0;
  if (p.y - floor <= MAX_FLOOR_CLEARANCE) return 0;
  return elevatedMs + Math.min(Math.max(dtMs, 0), 1000);
}

export function effectiveRange(w: Pick<WeaponStats, 'range'>, maxDist: number): number {
  const md = Number.isFinite(maxDist) && maxDist > 0 ? maxDist + 1 : w.range;
  return Math.min(w.range, md);
}

export interface Target {
  id: string;
  history: readonly PoseSample[];
}

export interface VictimHit {
  id: string;
  damage: number;
  zone: number;
  pellets: number;
  point: Pos;
  dist: number;
}

export function resolveHitscan(
  w: WeaponStats,
  origin: Pos,
  dir: V3,
  maxDist: number,
  seq: number,
  targets: readonly Target[],
  rewindMs: number,
  occluders: readonly Box[],
): VictimHit[] {
  const range = effectiveRange(w, maxDist);
  const poses: { id: string; pose: PoseSample }[] = [];
  for (const tg of targets) {
    const pose: PoseSample = { t: 0, x: 0, y: 0, z: 0, crouch: false };
    if (samplePose(tg.history, rewindMs, pose)) poses.push({ id: tg.id, pose });
  }
  const out = new Map<string, VictimHit>();
  const pd: V3 = { x: 0, y: 0, z: 0 };
  const pellets = Math.max(1, Math.round(w.pellets));
  for (let i = 0; i < pellets; i++) {
    if (pellets === 1 && w.spreadDeg <= 0) {
      pd.x = dir.x;
      pd.y = dir.y;
      pd.z = dir.z;
    } else {
      spreadDirection(dir, w.spreadDeg, seq, i, pd);
    }
    let best: { id: string; t: number; zone: number } | null = null;
    for (const p of poses) {
      const h = hitPlayer(origin, pd, range, p.pose.x, p.pose.y, p.pose.z, p.pose.crouch);
      if (h && (!best || h.t < best.t)) best = { id: p.id, t: h.t, zone: h.zone };
    }
    if (!best) continue;
    if (segmentBlocked(origin, pd, best.t, occluders, OCCLUDER_SHRINK)) continue;
    const dmg = hitDamage(w, best.t, best.zone);
    const prev = out.get(best.id);
    const point = { x: origin.x + pd.x * best.t, y: origin.y + pd.y * best.t, z: origin.z + pd.z * best.t };
    if (prev) {
      prev.damage = Math.round((prev.damage + dmg) * 10) / 10;
      prev.pellets++;
      if (best.zone === HIT_ZONE_HEAD) prev.zone = HIT_ZONE_HEAD;
    } else {
      out.set(best.id, { id: best.id, damage: dmg, zone: best.zone, pellets: 1, point, dist: best.t });
    }
  }
  return [...out.values()];
}

export function applyDamage(hp: number, damage: number): { hp: number; killed: boolean } {
  const d = Number.isFinite(damage) && damage > 0 ? damage : 0;
  const next = Math.max(0, Math.round((hp - d) * 10) / 10);
  return { hp: next, killed: hp > 0 && next <= 0 };
}

export function clampHp(hp: number): number {
  return Math.min(MAX_HP, Math.max(0, hp));
}

export interface ProjectileState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface LivePose {
  id: string;
  x: number;
  y: number;
  z: number;
  crouch: boolean;
}

export type ProjectileStep =
  | { kind: 'fly'; x: number; y: number; z: number }
  | { kind: 'hit'; victim: string | null; x: number; y: number; z: number; zone: number; dist: number };

export function stepProjectile(
  p: ProjectileState,
  dtSec: number,
  ownerId: string,
  players: readonly LivePose[],
  map: Pick<ServerMap, 'bounds' | 'killZ' | 'occluders'>,
): ProjectileStep {
  const speed = Math.hypot(p.vx, p.vy, p.vz);
  const len = speed * dtSec;
  if (len <= 1e-6) return { kind: 'hit', victim: null, x: p.x, y: p.y, z: p.z, zone: 0, dist: 0 };
  const d: V3 = { x: p.vx / speed, y: p.vy / speed, z: p.vz / speed };
  const o: V3 = { x: p.x, y: p.y, z: p.z };
  let best: { id: string; t: number; zone: number } | null = null;
  for (const pl of players) {
    if (pl.id === ownerId) continue;
    const h = hitPlayer(o, d, len + PROJECTILE_RADIUS, pl.x, pl.y, pl.z, pl.crouch);
    if (h && (!best || h.t < best.t)) best = { id: pl.id, t: h.t, zone: h.zone };
  }
  let wallT = Infinity;
  for (const b of map.occluders) {
    if (!segmentBlocked(o, d, len, [b], 0)) continue;
    let lo = 0;
    let hi = len;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (segmentBlocked(o, d, mid, [b], 0)) hi = mid;
      else lo = mid;
    }
    wallT = Math.min(wallT, hi);
  }
  if (best && best.t <= wallT) {
    return { kind: 'hit', victim: best.id, x: o.x + d.x * best.t, y: o.y + d.y * best.t, z: o.z + d.z * best.t, zone: best.zone, dist: best.t };
  }
  if (wallT < Infinity) {
    const t = Math.max(0, wallT - PROJECTILE_RADIUS);
    return { kind: 'hit', victim: null, x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t, zone: 0, dist: t };
  }
  const nx = o.x + d.x * len;
  const ny = o.y + d.y * len;
  const nz = o.z + d.z * len;
  if (!inBounds(map, nx, ny, nz)) return { kind: 'hit', victim: null, x: nx, y: ny, z: nz, zone: 0, dist: len };
  return { kind: 'fly', x: nx, y: ny, z: nz };
}

export function splashTargets(w: Pick<WeaponStats, 'damage' | 'splashRadius'>, at: Pos, players: readonly LivePose[], exclude: string | null, occluders: readonly Box[] = []): { id: string; damage: number }[] {
  const out: { id: string; damage: number }[] = [];
  if (w.splashRadius <= 0) return out;
  for (const pl of players) {
    if (pl.id === exclude) continue;
    const cy = pl.y + (pl.crouch ? 0.6 : 0.9);
    const dist = Math.hypot(pl.x - at.x, cy - at.y, pl.z - at.z);
    const dmg = splashDamage(w, dist);
    if (dmg <= 0) continue;
    if (dist > 1e-3 && occluders.length > 0) {
      const d = { x: (pl.x - at.x) / dist, y: (cy - at.y) / dist, z: (pl.z - at.z) / dist };
      if (segmentBlocked(at, d, dist, occluders, OCCLUDER_SHRINK)) continue;
    }
    out.push({ id: pl.id, damage: dmg });
  }
  return out;
}

export function sanitizePlayerName(v: string, fallback: string): string {
  let out = '';
  for (const ch of v) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 32 || c === 127) continue;
    out += ch;
    if (out.length >= 24) break;
  }
  out = out.trim().replace(/\s+/g, ' ');
  return out.length > 0 ? out : fallback;
}

const GLB_URL_RE = /^\/api\/forge\/assets\/[A-Za-z0-9_-]{1,80}\.glb$/;
const STARTER_WEAPON_RE = /^\/api\/forge\/starter\/weapons\/[a-z0-9-]{1,64}\.glb$/;
const CHARACTER_URL_RE = /^\/api\/forge\/(assets\/[A-Za-z0-9_-]{1,80}|starter\/characters\/[a-z0-9-]{1,64})\.glb$/;

export function validCharacterUrl(url: string): boolean {
  return url === '' || CHARACTER_URL_RE.test(url);
}

export function validGlbUrl(url: string): boolean {
  return url === '' || GLB_URL_RE.test(url) || STARTER_WEAPON_RE.test(url);
}

export interface MoveWindow {
  stamina: number;
  sinceDrainMs: number;
  winDist: number;
  winMs: number;
  crouchMs: number;
}

export const MOVE_WINDOW_MS = 500;

export function newMoveWindow(): MoveWindow {
  return { stamina: STAMINA_MAX, sinceDrainMs: STAMINA_REGEN_DELAY_MS, winDist: 0, winMs: 0, crouchMs: 0 };
}

export function speedLimit(w: Pick<MoveWindow, 'stamina' | 'crouchMs' | 'winMs'>): number {
  if (w.winMs > 0 && w.crouchMs >= w.winMs) return CROUCH_SPEED * MAX_MOVE_MULT;
  if (w.stamina > -STAMINA_SERVER_SLACK) return SPRINT_SPEED * MAX_MOVE_MULT;
  return WALK_SPEED * MAX_MOVE_MULT;
}

export function trackMove(w: MoveWindow, horiz: number, dtMs: number, crouch: boolean, grounded: boolean): { verdict: 'ok' | 'too_fast'; speed: number; limit: number; closed: boolean } {
  const dt = Math.min(Math.max(dtMs, 0), 1000);
  w.winDist += Math.max(0, horiz);
  w.winMs += dt;
  w.crouchMs = crouch && grounded ? w.crouchMs + dt : 0;
  if (w.winMs < MOVE_WINDOW_MS) return { verdict: 'ok', speed: 0, limit: 0, closed: false };
  const secs = w.winMs / 1000;
  const speed = w.winDist / secs;
  const limit = speedLimit(w);
  const sprinting = speed > WALK_SPEED * MAX_MOVE_MULT * 1.08;
  if (sprinting) {
    w.stamina = Math.max(-STAMINA_SERVER_SLACK * 2, w.stamina - STAMINA_DRAIN_PER_S * secs);
    w.sinceDrainMs = 0;
  } else {
    w.sinceDrainMs += w.winMs;
    if (w.sinceDrainMs >= STAMINA_REGEN_DELAY_MS) w.stamina = Math.min(STAMINA_MAX, w.stamina + STAMINA_REGEN_PER_S * secs);
  }
  const verdict = speed > limit * 1.2 + 0.6 ? 'too_fast' : 'ok';
  w.winDist = 0;
  w.winMs = 0;
  return { verdict, speed, limit, closed: true };
}
