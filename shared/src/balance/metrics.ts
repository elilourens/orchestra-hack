import { EYE_STAND, HIT_ZONE_HEAD, MAX_HP, PROJECTILE_TTL_MS } from '../constants.ts';
import { falloffMult, headCenterY, hitPlayer, spreadDirectionAt, type V3 } from '../hit.ts';
import type { WeaponStats } from '../weapon.ts';
import { BALANCE_TABLE, SIM_RANGES, ZOMBIE_TIERS, archetypeOf, type Archetype } from './table.ts';

export const AIM_BODY_Y = 1.05;
const SAMPLES = 160;
const GOLDEN = 0.6180339887498949;

export type AimZone = 'body' | 'head';

export interface ZoneSplit {
  head: number;
  body: number;
  miss: number;
}

export type BalanceStats = Pick<WeaponStats, 'fireMode' | 'damage' | 'pellets' | 'headMult' | 'rpm' | 'magSize' | 'reloadMs' | 'range' | 'falloffStart' | 'falloffMin' | 'spreadDeg' | 'projectileSpeed'>;

const splitCache = new Map<string, ZoneSplit>();

export function aimHeight(aim: AimZone): number {
  return aim === 'head' ? headCenterY(false) : AIM_BODY_Y;
}

export function aimDirection(dist: number, aim: AimZone, out: V3): V3 {
  const dy = aimHeight(aim) - EYE_STAND;
  const l = Math.hypot(dist, dy);
  out.x = 0;
  out.y = dy / l;
  out.z = -dist / l;
  return out;
}

export function spreadSample(i: number, n: number): [number, number] {
  const r1 = (i * GOLDEN) % 1;
  const r2 = (i + 0.5) / n;
  return [r1, r2];
}

export function zoneSplit(spreadDeg: number, dist: number, aim: AimZone, reach: number): ZoneSplit {
  const capped = Math.min(reach, dist + 1);
  const key = `${spreadDeg}|${dist}|${aim}|${capped}`;
  const hit = splitCache.get(key);
  if (hit) return hit;
  const o: V3 = { x: 0, y: EYE_STAND, z: 0 };
  const base = aimDirection(dist, aim, { x: 0, y: 0, z: 0 });
  const d: V3 = { x: 0, y: 0, z: 0 };
  const n = spreadDeg > 0 ? SAMPLES : 1;
  let head = 0;
  let body = 0;
  for (let i = 0; i < n; i++) {
    if (spreadDeg > 0) {
      const [r1, r2] = spreadSample(i, n);
      spreadDirectionAt(base, spreadDeg, r1, r2, d);
    } else {
      d.x = base.x;
      d.y = base.y;
      d.z = base.z;
    }
    const h = hitPlayer(o, d, capped, 0, 0, -dist, false);
    if (!h) continue;
    if (h.zone === HIT_ZONE_HEAD) head++;
    else body++;
  }
  const out = { head: head / n, body: body / n, miss: (n - head - body) / n };
  if (splitCache.size > 4000) splitCache.clear();
  splitCache.set(key, out);
  return out;
}

export function reachOf(w: Pick<WeaponStats, 'fireMode' | 'range' | 'projectileSpeed'>): number {
  return w.fireMode === 'projectile' ? w.projectileSpeed * (PROJECTILE_TTL_MS / 1000) : w.range;
}

export function travelTime(w: Pick<WeaponStats, 'fireMode' | 'projectileSpeed'>, dist: number): number {
  return w.fireMode === 'projectile' && w.projectileSpeed > 0 ? dist / w.projectileSpeed : 0;
}

export function expectedShotDamage(w: BalanceStats, dist: number, aim: AimZone = 'body', spreadDeg = w.spreadDeg): number {
  const s = zoneSplit(spreadDeg, dist, aim, reachOf(w));
  return w.damage * falloffMult(w, dist) * w.pellets * (s.head * w.headMult + s.body);
}

export function exactShotDamage(w: BalanceStats, dist: number, aim: AimZone): number {
  if (dist > reachOf(w)) return 0;
  return w.damage * w.pellets * (aim === 'head' ? w.headMult : 1) * falloffMult(w, dist);
}

export function shotsToKill(perShot: number, hp: number): number {
  if (!(perShot > 0)) return Infinity;
  return Math.max(1, Math.ceil(hp / perShot - 1e-9));
}

export function timeForShots(w: Pick<WeaponStats, 'rpm' | 'magSize' | 'reloadMs'>, n: number): number {
  if (!Number.isFinite(n)) return Infinity;
  const interval = 60 / w.rpm;
  const reloads = Math.floor((n - 1) / Math.max(1, w.magSize));
  const reloadGap = Math.max(interval, w.reloadMs / 1000);
  return (n - 1 - reloads) * interval + reloads * reloadGap;
}

export function ttkFor(w: BalanceStats, perShot: number, dist: number, hp: number): number {
  const n = shotsToKill(perShot, hp);
  return timeForShots(w, n) + (Number.isFinite(n) ? travelTime(w, dist) : 0);
}

export function ttkAt(w: BalanceStats, dist: number, hp = MAX_HP, aim: AimZone = 'body', spreadDeg = w.spreadDeg): number {
  return ttkFor(w, expectedShotDamage(w, dist, aim, spreadDeg), dist, hp);
}

export function exactTtkAt(w: BalanceStats, dist: number, hp: number, aim: AimZone): number {
  return ttkFor(w, exactShotDamage(w, dist, aim), dist, hp);
}

export function sustainedDps(w: Pick<WeaponStats, 'damage' | 'pellets' | 'rpm' | 'magSize' | 'reloadMs'>): number {
  const shotDamage = w.damage * w.pellets;
  const fireTime = (w.magSize * 60) / w.rpm;
  const cycleTime = fireTime + w.reloadMs / 1000;
  const burstDps = (shotDamage * w.rpm) / 60;
  const sustained = (shotDamage * w.magSize) / cycleTime;
  return Math.max(sustained, burstDps * 0.85);
}

export function burstDpsAt(w: BalanceStats, dist: number): number {
  return (expectedShotDamage(w, dist) * w.rpm) / 60;
}

export function sustainedDpsAt(w: BalanceStats, dist: number): number {
  const interval = 60 / w.rpm;
  const mag = Math.max(1, w.magSize);
  const cycle = (mag - 1) * interval + Math.max(interval, w.reloadMs / 1000);
  return (expectedShotDamage(w, dist) * mag) / cycle;
}

export interface RangeMetrics {
  dist: number;
  bodyShot: number;
  headShot: number;
  shotsToKill: number;
  ttk: number;
  ttkHead: number;
  zombies: Record<string, number>;
}

export interface WeaponMetrics {
  archetype: Archetype;
  refRange: number;
  burstDps: number;
  sustainedDps: number;
  oneShotBody: boolean;
  oneShotHead: boolean;
  ranges: RangeMetrics[];
}

export function weaponMetrics(w: WeaponStats, ranges: readonly number[] = SIM_RANGES): WeaponMetrics {
  const archetype = archetypeOf(w);
  const env = BALANCE_TABLE[archetype].envelope;
  const out: RangeMetrics[] = [];
  for (const dist of ranges) {
    const bodyShot = expectedShotDamage(w, dist, 'body');
    const headShot = expectedShotDamage(w, dist, 'head');
    const zombies: Record<string, number> = {};
    for (const z of ZOMBIE_TIERS) zombies[z.id] = ttkFor(w, bodyShot, dist, z.hp);
    out.push({ dist, bodyShot, headShot, shotsToKill: shotsToKill(bodyShot, MAX_HP), ttk: ttkFor(w, bodyShot, dist, MAX_HP), ttkHead: ttkFor(w, headShot, dist, MAX_HP), zombies });
  }
  return {
    archetype,
    refRange: env.refRange,
    burstDps: burstDpsAt(w, env.refRange),
    sustainedDps: sustainedDpsAt(w, env.refRange),
    oneShotBody: w.damage * w.pellets >= MAX_HP,
    oneShotHead: w.damage * w.pellets * w.headMult >= MAX_HP,
    ranges: out,
  };
}
