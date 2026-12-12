import {
  ZOMBIE_ATTACK_COOLDOWN_MS,
  ZOMBIE_ATTACK_RANGE,
  ZOMBIE_REPATH_MS,
  ZOMBIE_SEPARATION,
  ZOMBIE_SPAWN_MIN_PLAYER_DIST,
  decodeNav,
  findPath,
  hash01,
  nearestNode,
  neighbors,
  nodeAtCell,
  nodeX,
  nodeZ,
  smoothPath,
  walkableStraight,
  type NavGrid,
  type ServerMap,
} from '@oh/shared';

const navCache = new Map<string, NavGrid | null>();

export function navFor(map: ServerMap): NavGrid | null {
  if (navCache.has(map.id)) return navCache.get(map.id) ?? null;
  const g = map.nav ? decodeNav(map.nav) : null;
  navCache.set(map.id, g && g.count > 0 ? g : null);
  return navCache.get(map.id) ?? null;
}

export interface ZombieBody {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
}

export interface ZombieBrain {
  node: number;
  path: number[];
  pathIdx: number;
  target: string;
  repathAt: number;
  lastAttackAt: number;
}

export interface ZTarget {
  id: string;
  x: number;
  y: number;
  z: number;
}

export interface ZStep {
  moved: boolean;
  attack: boolean;
  attacking: boolean;
  repathed: boolean;
}

export function encodePath(p: readonly number[]): string {
  return p.join(',');
}

export function decodePath(s: string): number[] {
  if (!s) return [];
  const out: number[] = [];
  for (const part of s.split(',')) {
    const n = Number(part);
    if (Number.isInteger(n) && n >= 0) out.push(n);
  }
  return out;
}

export function chooseTarget(body: ZombieBody, current: string, players: readonly ZTarget[]): ZTarget | null {
  let best: ZTarget | null = null;
  let bestD = Infinity;
  let cur: ZTarget | null = null;
  let curD = Infinity;
  for (const p of players) {
    const d = Math.hypot(p.x - body.x, p.z - body.z) + Math.abs(p.y - body.y) * 3;
    if (d < bestD) {
      bestD = d;
      best = p;
    }
    if (p.id === current) {
      cur = p;
      curD = d;
    }
  }
  if (cur && curD <= bestD * 1.4 + 1) return cur;
  return best;
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export function yawToward(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

function tryMove(g: NavGrid, body: ZombieBody, brain: ZombieBrain, nx: number, nz: number): boolean {
  const ix = Math.round(nx / g.cell);
  const iz = Math.round(nz / g.cell);
  const cur = brain.node;
  let next: number;
  if (cur >= 0 && ix === g.ix[cur] && iz === g.iz[cur]) next = cur;
  else {
    const cand = nodeAtCell(g, ix, iz, body.y);
    if (cand < 0) return false;
    if (cur >= 0) {
      const nb: number[] = [];
      if (!neighbors(g, cur, nb).includes(cand)) return false;
    }
    next = cand;
  }
  body.x = nx;
  body.z = nz;
  const ty = g.y[next]!;
  body.y = Math.abs(ty - body.y) > 0.05 ? body.y + (ty - body.y) * 0.6 : ty;
  brain.node = next;
  return true;
}

export function stepZombie(
  g: NavGrid,
  body: ZombieBody,
  brain: ZombieBrain,
  target: ZTarget | null,
  others: readonly { x: number; z: number }[],
  nowMs: number,
  dt: number,
  salt: number,
): ZStep {
  const out: ZStep = { moved: false, attack: false, attacking: false, repathed: false };
  if (brain.node < 0 || brain.node >= g.count) brain.node = nearestNode(g, body.x, body.y, body.z, 6, 3);
  if (!target) return out;
  brain.target = target.id;
  const dx = target.x - body.x;
  const dz = target.z - body.z;
  const dist = Math.hypot(dx, dz);
  const dy = Math.abs(target.y - body.y);
  if (dist <= ZOMBIE_ATTACK_RANGE && dy < 1.3) {
    body.yaw = yawToward(dx, dz);
    out.attacking = true;
    if (nowMs - brain.lastAttackAt >= ZOMBIE_ATTACK_COOLDOWN_MS) {
      brain.lastAttackAt = nowMs;
      out.attack = true;
    }
    return out;
  }
  const goal = nearestNode(g, target.x, target.y, target.z, 4, 2.5);
  if (brain.node >= 0 && goal >= 0 && (nowMs >= brain.repathAt || brain.path.length === 0 || brain.pathIdx >= brain.path.length)) {
    const res = findPath(g, brain.node, goal, 5000);
    brain.path = smoothPath(g, res.nodes);
    brain.pathIdx = brain.path.length > 1 ? 1 : 0;
    brain.repathAt = nowMs + ZOMBIE_REPATH_MS * (0.75 + hash01(salt + nowMs) * 0.5);
    out.repathed = true;
  }
  let wx = target.x;
  let wz = target.z;
  const direct = dist < 3.5 && dy < 0.8 && brain.node >= 0 && goal >= 0 && walkableStraight(g, brain.node, goal);
  if (!direct) {
    while (brain.pathIdx < brain.path.length) {
      const n = brain.path[brain.pathIdx]!;
      if (Math.hypot(nodeX(g, n) - body.x, nodeZ(g, n) - body.z) > 0.35) break;
      brain.pathIdx++;
    }
    if (brain.pathIdx < brain.path.length) {
      const n = brain.path[brain.pathIdx]!;
      wx = nodeX(g, n);
      wz = nodeZ(g, n);
    }
  }
  let mx = wx - body.x;
  let mz = wz - body.z;
  const ml = Math.hypot(mx, mz);
  if (ml < 1e-4) return out;
  mx /= ml;
  mz /= ml;
  let sx = 0;
  let sz = 0;
  for (const o of others) {
    const ox = body.x - o.x;
    const oz = body.z - o.z;
    const d = Math.hypot(ox, oz);
    if (d >= ZOMBIE_SEPARATION) continue;
    if (d < 1e-3) {
      const a = hash01(salt) * Math.PI * 2;
      sx += Math.cos(a);
      sz += Math.sin(a);
      continue;
    }
    const w = (ZOMBIE_SEPARATION - d) / ZOMBIE_SEPARATION;
    sx += (ox / d) * w;
    sz += (oz / d) * w;
  }
  let vx = mx + sx * 1.3;
  let vz = mz + sz * 1.3;
  const vl = Math.hypot(vx, vz);
  if (vl < 1e-4) return out;
  vx /= vl;
  vz /= vl;
  const step = Math.min(body.speed * dt, Math.max(0, dist - ZOMBIE_ATTACK_RANGE * 0.8));
  if (step <= 1e-4) return out;
  const want = yawToward(mx, mz);
  const turn = wrapAngle(want - body.yaw);
  body.yaw = wrapAngle(body.yaw + Math.max(-0.6, Math.min(0.6, turn)));
  if (tryMove(g, body, brain, body.x + vx * step, body.z + vz * step)) out.moved = true;
  else if (tryMove(g, body, brain, body.x + mx * step, body.z + mz * step)) out.moved = true;
  else if (Math.abs(mx) > 0.2 && tryMove(g, body, brain, body.x + Math.sign(mx) * step, body.z)) out.moved = true;
  else if (Math.abs(mz) > 0.2 && tryMove(g, body, brain, body.x, body.z + Math.sign(mz) * step)) out.moved = true;
  else brain.repathAt = 0;
  return out;
}

export function pickZombieSpawn(map: ServerMap, players: readonly ZTarget[], salt: number): [number, number, number] | null {
  const spots = map.zombieSpawns;
  if (spots.length === 0) return null;
  const far = spots.filter(s => players.every(p => Math.hypot(p.x - s[0], p.z - s[2]) >= ZOMBIE_SPAWN_MIN_PLAYER_DIST));
  const pool = far.length > 0 ? far : spots;
  const s = pool[Math.floor(hash01(salt) * pool.length) % pool.length]!;
  return [s[0], s[1], s[2]];
}

export function jitterSpawn(g: NavGrid, s: readonly [number, number, number], salt: number): { x: number; y: number; z: number; node: number } {
  for (let k = 0; k < 6; k++) {
    const a = hash01(salt * 3 + k) * Math.PI * 2;
    const r = hash01(salt * 7 + k) * 1.2;
    const x = s[0] + Math.cos(a) * r;
    const z = s[2] + Math.sin(a) * r;
    const n = nodeAtCell(g, Math.round(x / g.cell), Math.round(z / g.cell), s[1]);
    if (n >= 0) return { x, y: g.y[n]!, z, node: n };
  }
  const n = nearestNode(g, s[0], s[1], s[2], 6, 3);
  return n >= 0 ? { x: nodeX(g, n), y: g.y[n]!, z: nodeZ(g, n), node: n } : { x: s[0], y: s[1], z: s[2], node: -1 };
}

export const ZOMBIE_HISTORY_MS = 400;

export function pushHistorySample(hist: string, tMs: number, x: number, y: number, z: number): string {
  const keep = decodeHistory(hist).filter(h => h.t >= tMs - ZOMBIE_HISTORY_MS && h.t < tMs);
  keep.push({ t: tMs, x, y, z, crouch: false });
  return keep.map(h => `${Math.round(h.t)},${h.x.toFixed(3)},${h.y.toFixed(3)},${h.z.toFixed(3)}`).join(';');
}

export function decodeHistory(hist: string): { t: number; x: number; y: number; z: number; crouch: boolean }[] {
  if (!hist) return [];
  const out: { t: number; x: number; y: number; z: number; crouch: boolean }[] = [];
  for (const part of hist.split(';')) {
    const [t, x, y, z] = part.split(',').map(Number);
    if ([t, x, y, z].every(v => Number.isFinite(v))) out.push({ t: t!, x: x!, y: y!, z: z!, crouch: false });
  }
  return out;
}

export class SpatialHash {
  private readonly cells = new Map<number, number[]>();
  readonly size: number;

  constructor(size: number) {
    this.size = size;
  }

  private key(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  insert(id: number, x: number, z: number): void {
    const k = this.key(Math.floor(x / this.size), Math.floor(z / this.size));
    const list = this.cells.get(k);
    if (list) list.push(id);
    else this.cells.set(k, [id]);
  }

  query(x: number, z: number, cb: (id: number) => void): void {
    const cx = Math.floor(x / this.size);
    const cz = Math.floor(z / this.size);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const id of this.cells.get(this.key(cx + dx, cz + dz)) ?? []) cb(id);
  }
}
