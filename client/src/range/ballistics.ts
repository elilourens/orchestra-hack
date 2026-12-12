import { HIT_ZONE_BODY, HIT_ZONE_HEAD, PROJECTILE_RADIUS, PROJECTILE_TTL_MS, hitDamage, hitPlayer, splashDamage, spreadDirection, type V3, type WeaponStats } from '@oh/shared';

export interface TargetPose {
  id: string;
  x: number;
  y: number;
  z: number;
  crouch: boolean;
}

export interface ShotHit {
  targetId: string;
  damage: number;
  zone: number;
  pellets: number;
  headPellets: number;
  dist: number;
  point: V3;
  splash: boolean;
}

export interface PelletTrace {
  end: V3;
  hit: boolean;
}

export type WallCast = (o: V3, d: V3, far: number) => number;

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function addHit(out: Map<string, ShotHit>, targetId: string, dmg: number, zone: number, dist: number, point: V3, splash: boolean): void {
  const prev = out.get(targetId);
  if (prev) {
    prev.damage = round1(prev.damage + dmg);
    if (!splash) {
      prev.pellets++;
      if (zone === HIT_ZONE_HEAD) {
        prev.headPellets++;
        prev.zone = HIT_ZONE_HEAD;
      }
    }
    return;
  }
  out.set(targetId, { targetId, damage: round1(dmg), zone, pellets: splash ? 0 : 1, headPellets: zone === HIT_ZONE_HEAD && !splash ? 1 : 0, dist, point, splash });
}

export function traceHitscan(w: WeaponStats, origin: V3, dir: V3, spreadDeg: number, seq: number, targets: readonly TargetPose[], wall: WallCast): { hits: ShotHit[]; pellets: PelletTrace[] } {
  const out = new Map<string, ShotHit>();
  const traces: PelletTrace[] = [];
  const pd: V3 = { x: 0, y: 0, z: 0 };
  const pellets = Math.max(1, Math.round(w.pellets));
  for (let i = 0; i < pellets; i++) {
    if (pellets === 1 && spreadDeg <= 0) {
      pd.x = dir.x;
      pd.y = dir.y;
      pd.z = dir.z;
    } else {
      spreadDirection(dir, spreadDeg, seq, i, pd);
    }
    let best: { id: string; t: number; zone: number } | null = null;
    for (const p of targets) {
      const h = hitPlayer(origin, pd, w.range, p.x, p.y, p.z, p.crouch);
      if (h && (!best || h.t < best.t)) best = { id: p.id, t: h.t, zone: h.zone };
    }
    const wallT = wall(origin, pd, w.range);
    if (best && (wallT < 0 || best.t <= wallT)) {
      const point = { x: origin.x + pd.x * best.t, y: origin.y + pd.y * best.t, z: origin.z + pd.z * best.t };
      addHit(out, best.id, hitDamage(w, best.t, best.zone), best.zone, best.t, point, false);
      traces.push({ end: point, hit: true });
    } else {
      const t = wallT >= 0 ? wallT : w.range;
      traces.push({ end: { x: origin.x + pd.x * t, y: origin.y + pd.y * t, z: origin.z + pd.z * t }, hit: false });
    }
  }
  return { hits: [...out.values()], pellets: traces };
}

export interface Projectile {
  id: number;
  seq: number;
  weaponKey: string;
  w: WeaponStats;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  travelled: number;
  age: number;
}

export interface ProjectileImpact {
  projectile: Projectile;
  point: V3;
  hits: ShotHit[];
}

export function spawnProjectiles(w: WeaponStats, weaponKey: string, origin: V3, dir: V3, spreadDeg: number, seq: number, nextId: () => number): Projectile[] {
  const out: Projectile[] = [];
  const pd: V3 = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < Math.max(1, Math.round(w.pellets)); i++) {
    if (spreadDeg > 0) spreadDirection(dir, spreadDeg, seq, i, pd);
    else {
      pd.x = dir.x;
      pd.y = dir.y;
      pd.z = dir.z;
    }
    out.push({ id: nextId(), seq, weaponKey, w, x: origin.x, y: origin.y, z: origin.z, vx: pd.x * w.projectileSpeed, vy: pd.y * w.projectileSpeed, vz: pd.z * w.projectileSpeed, travelled: 0, age: 0 });
  }
  return out;
}

export function stepProjectile(p: Projectile, dt: number, targets: readonly TargetPose[], wall: WallCast): ProjectileImpact | null {
  const speed = Math.hypot(p.vx, p.vy, p.vz);
  const len = speed * dt;
  p.age += dt;
  if (len <= 1e-6) return { projectile: p, point: { x: p.x, y: p.y, z: p.z }, hits: [] };
  const o: V3 = { x: p.x, y: p.y, z: p.z };
  const d: V3 = { x: p.vx / speed, y: p.vy / speed, z: p.vz / speed };
  let best: { id: string; t: number; zone: number } | null = null;
  for (const t of targets) {
    const h = hitPlayer(o, d, len + PROJECTILE_RADIUS, t.x, t.y, t.z, t.crouch);
    if (h && (!best || h.t < best.t)) best = { id: t.id, t: h.t, zone: h.zone };
  }
  const wallT = wall(o, d, len);
  let impactT = -1;
  let victim: { id: string; zone: number } | null = null;
  if (best && (wallT < 0 || best.t <= wallT)) {
    impactT = best.t;
    victim = { id: best.id, zone: best.zone };
  } else if (wallT >= 0) {
    impactT = Math.max(0, wallT - PROJECTILE_RADIUS);
  }
  if (impactT < 0) {
    p.x += d.x * len;
    p.y += d.y * len;
    p.z += d.z * len;
    p.travelled += len;
    if (p.age * 1000 >= PROJECTILE_TTL_MS) return { projectile: p, point: { x: p.x, y: p.y, z: p.z }, hits: [] };
    return null;
  }
  const point = { x: o.x + d.x * impactT, y: o.y + d.y * impactT, z: o.z + d.z * impactT };
  const travelled = p.travelled + impactT;
  const hits = new Map<string, ShotHit>();
  if (victim) addHit(hits, victim.id, hitDamage(p.w, travelled, victim.zone || HIT_ZONE_BODY), victim.zone || HIT_ZONE_BODY, travelled, point, false);
  if (p.w.splashRadius > 0) {
    for (const t of targets) {
      if (victim && t.id === victim.id) continue;
      const cy = t.y + (t.crouch ? 0.6 : 0.9);
      const dmg = splashDamage(p.w, Math.hypot(t.x - point.x, cy - point.y, t.z - point.z));
      if (dmg > 0) addHit(hits, t.id, dmg, HIT_ZONE_BODY, travelled, point, true);
    }
  }
  return { projectile: p, point, hits: [...hits.values()] };
}
