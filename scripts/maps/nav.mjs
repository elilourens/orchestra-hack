import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cellKey, encodeNav, NAV_DIRS } from '../../shared/src/nav.ts';
import { capsuleHits, groundAt, insideSolid, rayBlocked } from './physics.mjs';

export const NAV_CELL = 0.5;
export const NAV_RADIUS = 0.3;
export const NAV_HEIGHT = 1.7;
export const NAV_STEP = 0.42;
const ZOMBIE_SPAWN_MIN = 6;
const ZOMBIE_SPAWN_IDEAL = 10;

function inLimits(x, y, z, b) {
  return x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2] && y >= b.min[1] && y <= b.max[1];
}

export function buildNavGraph(bvh, seeds, bounds, { cell = NAV_CELL, radius = NAV_RADIUS, maxNodes = 60000 } = {}) {
  const nodes = [];
  const byCell = new Map();
  const find = (ix, iz, y) => {
    const list = byCell.get(cellKey(ix, iz));
    if (!list) return -1;
    for (const i of list) if (Math.abs(nodes[i].y - y) < 0.6) return i;
    return -1;
  };
  const add = (ix, iz, y) => {
    const i = nodes.length;
    nodes.push({ ix, iz, y: Math.round(y * 100) / 100, mask: 0, comp: -1 });
    const k = cellKey(ix, iz);
    const list = byCell.get(k);
    if (list) list.push(i);
    else byCell.set(k, [i]);
    return i;
  };
  const standable = (x, g, z) => capsuleHits(bvh, x, g, z, radius, NAV_HEIGHT, NAV_STEP).hits === 0 && !insideSolid(bvh, x, g + 1, z);
  const queue = [];
  for (const s of seeds) {
    const ix = Math.round(s[0] / cell);
    const iz = Math.round(s[2] / cell);
    const g = groundAt(bvh, ix * cell, s[1] + 0.3, iz * cell, 0.4);
    if (g === null || !inLimits(ix * cell, g, iz * cell, bounds)) continue;
    if (find(ix, iz, g) >= 0) continue;
    if (!standable(ix * cell, g, iz * cell)) continue;
    queue.push(add(ix, iz, g));
  }
  let head = 0;
  const rejected = new Set();
  while (head < queue.length && nodes.length < maxNodes) {
    const i = queue[head++];
    const n = nodes[i];
    for (let d = 0; d < 4; d++) {
      const [dx, dz] = NAV_DIRS[d];
      const nx = n.ix + dx;
      const nz = n.iz + dz;
      const x = nx * cell;
      const z = nz * cell;
      const g = groundAt(bvh, x, n.y, z, NAV_STEP);
      if (g === null || g < n.y - 0.6 || g > n.y + NAV_STEP + 0.05 || !inLimits(x, g, z, bounds)) continue;
      let j = find(nx, nz, g);
      if (j < 0) {
        const rk = `${nx},${nz},${Math.round(g * 4)}`;
        if (rejected.has(rk)) continue;
        if (!standable(x, g, z)) {
          rejected.add(rk);
          continue;
        }
        if (rayBlocked(bvh, [n.ix * cell, n.y + 0.55, n.iz * cell], [x, g + 0.55, z])) continue;
        j = add(nx, nz, g);
        queue.push(j);
      } else if (rayBlocked(bvh, [n.ix * cell, n.y + 0.55, n.iz * cell], [x, g + 0.55, z])) continue;
      n.mask |= 1 << d;
      const back = d ^ 1;
      if (Math.abs(nodes[j].y - n.y) <= NAV_STEP + 0.2) nodes[j].mask |= 1 << back;
    }
  }
  for (const n of nodes) {
    for (let d = 0; d < 4; d++) {
      if ((n.mask & (1 << d)) === 0) continue;
      const [dx, dz] = NAV_DIRS[d];
      const j = find(n.ix + dx, n.iz + dz, n.y);
      if (j < 0 || (nodes[j].mask & (1 << (d ^ 1))) === 0) n.mask &= ~(1 << d);
    }
  }
  let comps = 0;
  const compSize = [];
  for (let s = 0; s < nodes.length; s++) {
    if (nodes[s].comp >= 0) continue;
    const c = comps++;
    let size = 0;
    const stack = [s];
    nodes[s].comp = c;
    while (stack.length) {
      const i = stack.pop();
      size++;
      const n = nodes[i];
      for (let d = 0; d < 4; d++) {
        if ((n.mask & (1 << d)) === 0) continue;
        const [dx, dz] = NAV_DIRS[d];
        const j = find(n.ix + dx, n.iz + dz, n.y);
        if (j >= 0 && nodes[j].comp < 0) {
          nodes[j].comp = c;
          stack.push(j);
        }
      }
    }
    compSize.push(size);
  }
  return { nodes, find, cell, comps, compSize, truncated: nodes.length >= maxNodes };
}

function interior(graph, i) {
  const n = graph.nodes[i];
  if (n.mask !== 15) return false;
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (graph.find(n.ix + dx, n.iz + dz, n.y) < 0) return false;
  return true;
}

export function pickZombieSpawns(graph, playerSpawns, count) {
  const nodes = graph.nodes;
  const compVotes = new Map();
  for (const s of playerSpawns) {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const d = Math.hypot(n.ix * graph.cell - s[0], n.iz * graph.cell - s[2]) + Math.abs(n.y - s[1]) * 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best >= 0 && bd < 1.5) compVotes.set(nodes[best].comp, (compVotes.get(nodes[best].comp) ?? 0) + 1);
  }
  let comp = -1;
  let votes = -1;
  for (const [c, v] of compVotes) if (v > votes || (v === votes && graph.compSize[c] > graph.compSize[comp])) [comp, votes] = [c, v];
  const cand = [];
  for (let i = 0; i < nodes.length; i++) if (nodes[i].comp === comp && interior(graph, i)) cand.push(i);
  const chosen = [];
  const pts = playerSpawns.map(s => [s[0], s[2]]);
  for (let k = 0; k < count && cand.length; k++) {
    let best = -1;
    let bs = -Infinity;
    for (const i of cand) {
      const x = nodes[i].ix * graph.cell;
      const z = nodes[i].iz * graph.cell;
      let nearP = Infinity;
      for (const p of pts) nearP = Math.min(nearP, Math.hypot(p[0] - x, p[1] - z));
      if (nearP < ZOMBIE_SPAWN_MIN) continue;
      let nearC = 40;
      for (const c of chosen) nearC = Math.min(nearC, Math.hypot(c[0] - x, c[2] - z));
      const score = -Math.abs(nearP - ZOMBIE_SPAWN_IDEAL) * 3 + Math.min(nearC, 25);
      if (score > bs) {
        bs = score;
        best = i;
      }
    }
    if (best < 0) break;
    const n = nodes[best];
    chosen.push([Math.round(n.ix * graph.cell * 100) / 100, n.y, Math.round(n.iz * graph.cell * 100) / 100]);
  }
  return { spawns: chosen, comp, compNodes: graph.compSize[comp] ?? 0 };
}

export function defaultZombieSpawnCount(id) {
  return id === 'corgi-horror' ? 6 : 4;
}

export function buildMapNav(bvh, manifest, { id, zombieSpawnCount } = {}) {
  const seeds = [...manifest.spawns.map(s => s.pos), ...manifest.teleports.map(t => t.to.pos), ...(manifest.zombieSpawns ?? [])];
  const graph = buildNavGraph(bvh, seeds, manifest.bounds);
  let zombieSpawns = manifest.zombieSpawns ?? [];
  let picked = null;
  const valid = zombieSpawns.filter(p => {
    const i = graph.find(Math.round(p[0] / graph.cell), Math.round(p[2] / graph.cell), p[1]);
    return i >= 0;
  });
  if (valid.length === 0 || valid.length < zombieSpawns.length) {
    picked = pickZombieSpawns(graph, manifest.spawns.map(s => s.pos), zombieSpawnCount ?? defaultZombieSpawnCount(id ?? manifest.id));
    zombieSpawns = [...valid, ...picked.spawns].slice(0, Math.max(valid.length, picked.spawns.length));
  }
  const nav = encodeNav(graph.cell, graph.nodes);
  const stats = { nodes: graph.nodes.length, comps: graph.comps, largest: Math.max(0, ...graph.compSize), truncated: graph.truncated, picked: picked ? picked.spawns.length : 0 };
  return { nav, zombieSpawns, stats };
}

export function navText(nav) {
  return JSON.stringify({ cell: nav.cell, count: nav.count, data: nav.data }) + '\n';
}

export function readNav(dir) {
  const p = join(dir, 'nav.json');
  if (!existsSync(p)) return null;
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'));
    if (typeof j.cell === 'number' && typeof j.count === 'number' && typeof j.data === 'string') return j;
  } catch {
    return null;
  }
  return null;
}

export function writeNavIfChanged(dir, nav) {
  const p = join(dir, 'nav.json');
  const text = navText(nav);
  if (existsSync(p) && readFileSync(p, 'utf8') === text) return false;
  writeFileSync(p, text);
  return true;
}
