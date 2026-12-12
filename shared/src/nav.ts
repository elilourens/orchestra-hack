export interface NavData {
  cell: number;
  count: number;
  data: string;
}

export interface NavGrid {
  cell: number;
  count: number;
  ix: Int16Array;
  iz: Int16Array;
  y: Float32Array;
  mask: Uint8Array;
  index: Map<number, number[]>;
}

export const NAV_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export const NAV_MAX_CLIMB = 0.6;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!;
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i]! << 16;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + '==';
  } else if (rest === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + '=';
  }
  return out;
}

export function decodeBase64(s: string): Uint8Array {
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) lookup[B64.charCodeAt(i)] = i;
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = lookup[clean.charCodeAt(i)]!;
    if (v < 0) continue;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buf >> bits) & 255;
    }
  }
  return out.subarray(0, o);
}

export function cellKey(ix: number, iz: number): number {
  return (ix + 32768) * 65536 + (iz + 32768);
}

export function encodeNav(cell: number, nodes: readonly { ix: number; iz: number; y: number; mask: number }[]): NavData {
  const buf = new Int16Array(nodes.length * 4);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    buf[i * 4] = n.ix;
    buf[i * 4 + 1] = n.iz;
    buf[i * 4 + 2] = Math.round(n.y * 100);
    buf[i * 4 + 3] = n.mask & 15;
  }
  const bytes = new Uint8Array(buf.length * 2);
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i]! & 0xffff;
    bytes[i * 2] = v & 255;
    bytes[i * 2 + 1] = v >> 8;
  }
  return { cell, count: nodes.length, data: encodeBase64(bytes) };
}

export function decodeNav(nav: NavData): NavGrid {
  const bytes = decodeBase64(nav.data);
  const count = Math.min(nav.count, Math.floor(bytes.length / 8));
  const g: NavGrid = {
    cell: nav.cell,
    count,
    ix: new Int16Array(count),
    iz: new Int16Array(count),
    y: new Float32Array(count),
    mask: new Uint8Array(count),
    index: new Map(),
  };
  const word = (k: number): number => {
    const v = bytes[k * 2]! | (bytes[k * 2 + 1]! << 8);
    return v >= 32768 ? v - 65536 : v;
  };
  for (let i = 0; i < count; i++) {
    g.ix[i] = word(i * 4);
    g.iz[i] = word(i * 4 + 1);
    g.y[i] = word(i * 4 + 2) / 100;
    g.mask[i] = word(i * 4 + 3) & 15;
    const k = cellKey(g.ix[i]!, g.iz[i]!);
    const list = g.index.get(k);
    if (list) list.push(i);
    else g.index.set(k, [i]);
  }
  return g;
}

export function nodeX(g: NavGrid, i: number): number {
  return g.ix[i]! * g.cell;
}

export function nodeZ(g: NavGrid, i: number): number {
  return g.iz[i]! * g.cell;
}

export function nodeAtCell(g: NavGrid, ix: number, iz: number, y: number, maxDy = NAV_MAX_CLIMB): number {
  const list = g.index.get(cellKey(ix, iz));
  if (!list) return -1;
  let best = -1;
  let bestD = Infinity;
  for (const i of list) {
    const d = Math.abs(g.y[i]! - y);
    if (d < bestD && d <= maxDy) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function nearestNode(g: NavGrid, x: number, y: number, z: number, radiusCells = 4, maxDy = 2.5): number {
  const cx = Math.round(x / g.cell);
  const cz = Math.round(z / g.cell);
  let best = -1;
  let bestD = Infinity;
  for (let r = 0; r <= radiusCells; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const list = g.index.get(cellKey(cx + dx, cz + dz));
        if (!list) continue;
        for (const i of list) {
          const dy = Math.abs(g.y[i]! - y);
          if (dy > maxDy) continue;
          const hx = nodeX(g, i) - x;
          const hz = nodeZ(g, i) - z;
          const d = hx * hx + hz * hz + dy * dy * 4;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    if (best >= 0 && r >= 1) break;
  }
  return best;
}

export function neighbor(g: NavGrid, i: number, dir: number): number {
  if ((g.mask[i]! & (1 << dir)) === 0) return -1;
  const d = NAV_DIRS[dir]!;
  return nodeAtCell(g, g.ix[i]! + d[0], g.iz[i]! + d[1], g.y[i]!);
}

export function neighbors(g: NavGrid, i: number, out: number[]): number[] {
  out.length = 0;
  const n4: number[] = [-1, -1, -1, -1];
  for (let d = 0; d < 4; d++) {
    const n = neighbor(g, i, d);
    n4[d] = n;
    if (n >= 0) out.push(n);
  }
  for (const [a, b] of [
    [0, 2],
    [0, 3],
    [1, 2],
    [1, 3],
  ] as const) {
    const na = n4[a]!;
    const nb = n4[b]!;
    if (na < 0 || nb < 0) continue;
    const da = neighbor(g, na, b);
    const db = neighbor(g, nb, a);
    if (da >= 0 && da === db) out.push(da);
  }
  return out;
}

class Heap {
  ids: number[] = [];
  keys: number[] = [];

  get size(): number {
    return this.ids.length;
  }

  push(id: number, key: number): void {
    const ids = this.ids;
    const keys = this.keys;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      ids[i] = ids[p]!;
      keys[i] = keys[p]!;
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }

  pop(): number {
    const ids = this.ids;
    const keys = this.keys;
    const top = ids[0]!;
    const lastId = ids.pop()!;
    const lastKey = keys.pop()!;
    const n = ids.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r]! < keys[l]! ? r : l;
        if (keys[c]! >= lastKey) break;
        ids[i] = ids[c]!;
        keys[i] = keys[c]!;
        i = c;
      }
      ids[i] = lastId;
      keys[i] = lastKey;
    }
    return top;
  }
}

export interface PathResult {
  nodes: number[];
  complete: boolean;
  expanded: number;
}

export function findPath(g: NavGrid, start: number, goal: number, maxExpand = 6000): PathResult {
  if (start < 0 || goal < 0) return { nodes: [], complete: false, expanded: 0 };
  if (start === goal) return { nodes: [start], complete: true, expanded: 0 };
  const gScore = new Map<number, number>();
  const came = new Map<number, number>();
  const closed = new Set<number>();
  const open = new Heap();
  const h = (i: number): number => {
    const dx = Math.abs(g.ix[i]! - g.ix[goal]!);
    const dz = Math.abs(g.iz[i]! - g.iz[goal]!);
    return (Math.max(dx, dz) + 0.4142 * Math.min(dx, dz)) * g.cell + Math.abs(g.y[i]! - g.y[goal]!);
  };
  gScore.set(start, 0);
  open.push(start, h(start));
  let best = start;
  let bestH = h(start);
  let expanded = 0;
  const nb: number[] = [];
  while (open.size > 0 && expanded < maxExpand) {
    const cur = open.pop();
    if (closed.has(cur)) continue;
    closed.add(cur);
    expanded++;
    if (cur === goal) {
      best = goal;
      break;
    }
    const hc = h(cur);
    if (hc < bestH) {
      bestH = hc;
      best = cur;
    }
    const gc = gScore.get(cur)!;
    for (const n of neighbors(g, cur, nb)) {
      if (closed.has(n)) continue;
      const diag = g.ix[n] !== g.ix[cur] && g.iz[n] !== g.iz[cur];
      const step = (diag ? 1.4142 : 1) * g.cell + Math.abs(g.y[n]! - g.y[cur]!);
      const tentative = gc + step;
      const prev = gScore.get(n);
      if (prev !== undefined && prev <= tentative) continue;
      gScore.set(n, tentative);
      came.set(n, cur);
      open.push(n, tentative + h(n));
    }
  }
  const nodes: number[] = [];
  let c: number | undefined = best;
  while (c !== undefined) {
    nodes.push(c);
    c = came.get(c);
  }
  nodes.reverse();
  return { nodes, complete: best === goal, expanded };
}

export function walkableStraight(g: NavGrid, from: number, to: number): boolean {
  const x0 = g.ix[from]!;
  const z0 = g.iz[from]!;
  const x1 = g.ix[to]!;
  const z1 = g.iz[to]!;
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
  let cur = from;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const ix = Math.round(x0 + (x1 - x0) * t);
    const iz = Math.round(z0 + (z1 - z0) * t);
    if (ix === g.ix[cur] && iz === g.iz[cur]) continue;
    const next = nodeAtCell(g, ix, iz, g.y[cur]!);
    if (next < 0) return false;
    const dx = ix - g.ix[cur]!;
    const dz = iz - g.iz[cur]!;
    if (Math.abs(dx) + Math.abs(dz) === 1) {
      const dir = dx === 1 ? 0 : dx === -1 ? 1 : dz === 1 ? 2 : 3;
      if (neighbor(g, cur, dir) !== next) return false;
    } else {
      const nb: number[] = [];
      if (!neighbors(g, cur, nb).includes(next)) return false;
    }
    cur = next;
  }
  return cur === to;
}

export function smoothPath(g: NavGrid, path: readonly number[], maxSkip = 12): number[] {
  if (path.length <= 2) return [...path];
  const out: number[] = [path[0]!];
  let i = 0;
  while (i < path.length - 1) {
    let j = Math.min(path.length - 1, i + maxSkip);
    while (j > i + 1 && !walkableStraight(g, path[i]!, path[j]!)) j--;
    out.push(path[j]!);
    i = j;
  }
  return out;
}
