import {
  BODY_RADIUS,
  CROUCH_HEIGHT,
  EYE_CROUCH,
  EYE_STAND,
  HEAD_RADIUS,
  HIT_ZONE_BODY,
  HIT_ZONE_HEAD,
  STAND_HEIGHT,
} from './constants.ts';
import type { WeaponStats } from './weapon.ts';

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export interface Box {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

export interface PoseSample {
  t: number;
  x: number;
  y: number;
  z: number;
  crouch: boolean;
}

export interface PlayerHit {
  t: number;
  zone: number;
}

export function raySphere(o: V3, d: V3, cx: number, cy: number, cz: number, r: number): number {
  const ox = o.x - cx;
  const oy = o.y - cy;
  const oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  if (c > 0 && b > 0) return -1;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const t = -b - Math.sqrt(disc);
  return t < 0 ? 0 : t;
}

export function rayCapsule(o: V3, d: V3, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): number {
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const oax = o.x - ax;
  const oay = o.y - ay;
  const oaz = o.z - az;
  const baba = bax * bax + bay * bay + baz * baz;
  const bard = bax * d.x + bay * d.y + baz * d.z;
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = d.x * oax + d.y * oay + d.z * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;
  const a = baba - bard * bard;
  const b = baba * rdoa - baoa * bard;
  const c = baba * oaoa - baoa * baoa - r * r * baba;
  const h = b * b - a * c;
  if (a > 1e-9 && h >= 0) {
    const t = (-b - Math.sqrt(h)) / a;
    const y = baoa + t * bard;
    if (y > 0 && y < baba && t >= 0) return t;
  }
  const t0 = raySphere(o, d, ax, ay, az, r);
  const t1 = raySphere(o, d, bx, by, bz, r);
  if (t0 < 0) return t1;
  if (t1 < 0) return t0;
  return Math.min(t0, t1);
}

export function rayAabb(o: V3, d: V3, min: readonly number[], max: readonly number[]): number {
  let tmin = -Infinity;
  let tmax = Infinity;
  const os = [o.x, o.y, o.z];
  const ds = [d.x, d.y, d.z];
  for (let i = 0; i < 3; i++) {
    const oi = os[i] ?? 0;
    const di = ds[i] ?? 0;
    const lo = min[i] ?? 0;
    const hi = max[i] ?? 0;
    if (Math.abs(di) < 1e-12) {
      if (oi < lo || oi > hi) return -1;
      continue;
    }
    let t1 = (lo - oi) / di;
    let t2 = (hi - oi) / di;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  if (tmax < 0) return -1;
  return tmin < 0 ? 0 : tmin;
}

export function pointInBox(p: V3, b: Box): boolean {
  return p.x >= b.min[0] && p.x <= b.max[0] && p.y >= b.min[1] && p.y <= b.max[1] && p.z >= b.min[2] && p.z <= b.max[2];
}

export function eyeHeight(crouch: boolean): number {
  return crouch ? EYE_CROUCH : EYE_STAND;
}

export function bodyHeight(crouch: boolean): number {
  return crouch ? CROUCH_HEIGHT : STAND_HEIGHT;
}

export function headCenterY(crouch: boolean): number {
  return eyeHeight(crouch) - 0.02;
}

export function hitPlayer(o: V3, d: V3, maxT: number, px: number, py: number, pz: number, crouch: boolean): PlayerHit | null {
  const hy = py + headCenterY(crouch);
  const th = raySphere(o, d, px, hy, pz, HEAD_RADIUS);
  const bodyTop = hy - HEAD_RADIUS - BODY_RADIUS * 0.5;
  const tb = rayCapsule(o, d, px, py + BODY_RADIUS, pz, px, bodyTop, pz, BODY_RADIUS);
  let best: PlayerHit | null = null;
  if (th >= 0 && th <= maxT) best = { t: th, zone: HIT_ZONE_HEAD };
  if (tb >= 0 && tb <= maxT && (!best || tb < best.t - HEAD_RADIUS)) best = { t: tb, zone: HIT_ZONE_BODY };
  return best;
}

export function segmentBlocked(o: V3, d: V3, maxT: number, occluders: readonly Box[], shrink: number): boolean {
  const mn = [0, 0, 0];
  const mx = [0, 0, 0];
  for (const b of occluders) {
    let ok = true;
    for (let i = 0; i < 3; i++) {
      const lo = (b.min[i] ?? 0) + shrink;
      const hi = (b.max[i] ?? 0) - shrink;
      if (lo >= hi) ok = false;
      mn[i] = lo;
      mx[i] = hi;
    }
    if (!ok) continue;
    const inside = o.x > mn[0]! && o.x < mx[0]! && o.y > mn[1]! && o.y < mx[1]! && o.z > mn[2]! && o.z < mx[2]!;
    if (inside) continue;
    const t = rayAabb(o, d, mn, mx);
    if (t >= 0 && t < maxT) return true;
  }
  return false;
}

export function falloffMult(w: Pick<WeaponStats, 'range' | 'falloffStart' | 'falloffMin'>, dist: number): number {
  if (dist <= w.falloffStart) return 1;
  if (dist >= w.range) return w.falloffMin;
  const k = (dist - w.falloffStart) / Math.max(1e-6, w.range - w.falloffStart);
  return 1 + (w.falloffMin - 1) * k;
}

export function hitDamage(w: Pick<WeaponStats, 'damage' | 'headMult' | 'range' | 'falloffStart' | 'falloffMin'>, dist: number, zone: number, pellets = 1): number {
  const zoneMult = zone === HIT_ZONE_HEAD ? w.headMult : 1;
  const v = w.damage * pellets * zoneMult * falloffMult(w, dist);
  return Math.round(v * 10) / 10;
}

export function splashDamage(w: Pick<WeaponStats, 'damage' | 'splashRadius'>, dist: number): number {
  if (w.splashRadius <= 0 || dist >= w.splashRadius) return 0;
  const k = 1 - dist / w.splashRadius;
  return Math.round(w.damage * (0.35 + 0.65 * k) * 10) / 10;
}

export function samplePose(history: readonly PoseSample[], t: number, out: PoseSample): boolean {
  const n = history.length;
  if (n === 0) return false;
  const first = history[0]!;
  const last = history[n - 1]!;
  if (t <= first.t) {
    copyPose(first, out);
    return true;
  }
  if (t >= last.t) {
    copyPose(last, out);
    return true;
  }
  for (let i = 1; i < n; i++) {
    const b = history[i]!;
    if (b.t >= t) {
      const a = history[i - 1]!;
      const span = b.t - a.t;
      const k = span > 0 ? (t - a.t) / span : 1;
      out.t = t;
      out.x = a.x + (b.x - a.x) * k;
      out.y = a.y + (b.y - a.y) * k;
      out.z = a.z + (b.z - a.z) * k;
      out.crouch = k < 0.5 ? a.crouch : b.crouch;
      return true;
    }
  }
  copyPose(last, out);
  return true;
}

function copyPose(src: PoseSample, out: PoseSample): void {
  out.t = src.t;
  out.x = src.x;
  out.y = src.y;
  out.z = src.z;
  out.crouch = src.crouch;
}

export function normalize(d: V3): boolean {
  const l = Math.hypot(d.x, d.y, d.z);
  if (!Number.isFinite(l) || l < 1e-6) return false;
  d.x /= l;
  d.y /= l;
  d.z /= l;
  return true;
}

export function yawPitchToDir(yaw: number, pitch: number, out: V3): V3 {
  const cp = Math.cos(pitch);
  out.x = -Math.sin(yaw) * cp;
  out.y = Math.sin(pitch);
  out.z = -Math.cos(yaw) * cp;
  return out;
}

export function dirToYawPitch(d: V3): { yaw: number; pitch: number } {
  const yaw = Math.atan2(-d.x, -d.z);
  const pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
  return { yaw, pitch };
}

export function spreadDirection(base: V3, spreadDeg: number, seed: number, index: number, out: V3): V3 {
  const r1 = hash01(seed * 7.31 + index * 13.7);
  const r2 = hash01(seed * 3.17 + index * 29.3 + 0.5);
  return spreadDirectionAt(base, spreadDeg, r1, r2, out);
}

export function spreadDirectionAt(base: V3, spreadDeg: number, r1: number, r2: number, out: V3): V3 {
  const ang = r1 * Math.PI * 2;
  const rad = Math.sqrt(r2) * Math.tan((spreadDeg * Math.PI) / 180);
  let ux = 0;
  let uy = 1;
  const uz = 0;
  if (Math.abs(base.y) > 0.95) {
    ux = 1;
    uy = 0;
  }
  let rx = uy * base.z - uz * base.y;
  let ry = uz * base.x - ux * base.z;
  let rz = ux * base.y - uy * base.x;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl;
  ry /= rl;
  rz /= rl;
  const qx = base.y * rz - base.z * ry;
  const qy = base.z * rx - base.x * rz;
  const qz = base.x * ry - base.y * rx;
  const c = Math.cos(ang) * rad;
  const s = Math.sin(ang) * rad;
  out.x = base.x + rx * c + qx * s;
  out.y = base.y + ry * c + qy * s;
  out.z = base.z + rz * c + qz * s;
  normalize(out);
  return out;
}

export function hash01(v: number): number {
  const s = Math.sin(v * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}
