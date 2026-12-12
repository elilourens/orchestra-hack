import type { Geom } from './mesh.ts';

type P2 = [number, number];

function quad(idx: number[], a: number, b: number, c: number, d: number): void {
  idx.push(a, b, c, a, c, d);
}

export function box(sx: number, sy: number, sz: number): Geom {
  const x = sx / 2;
  const y = sy / 2;
  const z = sz / 2;
  const pos = [-x, -y, -z, x, -y, -z, x, y, -z, -x, y, -z, -x, -y, z, x, -y, z, x, y, z, -x, y, z];
  const idx: number[] = [];
  quad(idx, 0, 3, 2, 1);
  quad(idx, 4, 5, 6, 7);
  quad(idx, 0, 4, 7, 3);
  quad(idx, 1, 2, 6, 5);
  quad(idx, 3, 7, 6, 2);
  quad(idx, 0, 1, 5, 4);
  return { pos, idx };
}

export function taperedBox(sx: number, sy: number, sz: number, frontScaleY: number, frontScaleX = 1): Geom {
  const g = box(sx, sy, sz);
  for (let i = 0; i < g.pos.length; i += 3) {
    if (g.pos[i + 2]! < 0) {
      g.pos[i] = g.pos[i]! * frontScaleX;
      g.pos[i + 1] = g.pos[i + 1]! * frontScaleY;
    }
  }
  return g;
}

export function chamferBox(sx: number, sy: number, sz: number, c: number): Geom {
  const ch = Math.max(0, Math.min(c, sx / 2 - 1e-4, sy / 2 - 1e-4, sz / 2 - 1e-4));
  const x = sx / 2;
  const y = sy / 2;
  const z = sz / 2;
  const outline: P2[] = [
    [-x + ch, -y],
    [x - ch, -y],
    [x, -y + ch],
    [x, y - ch],
    [x - ch, y],
    [-x + ch, y],
    [-x, y - ch],
    [-x, -y + ch],
  ];
  const ring = (zz: number, s: number): number[] => outline.flatMap(([px, py]) => [px * s, py * s, zz]);
  const shrink = Math.max(0.5, 1 - (2 * ch) / Math.max(sx, sy));
  const pos = [...ring(-z, shrink), ...ring(-z + ch, 1), ...ring(z - ch, 1), ...ring(z, shrink)];
  const n = outline.length;
  const idx: number[] = [];
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < n; i++) {
      const a = r * n + i;
      const b = r * n + ((i + 1) % n);
      quad(idx, a, b, b + n, a + n);
    }
  }
  for (let i = 1; i < n - 1; i++) {
    idx.push(0, i + 1, i);
    idx.push(3 * n, 3 * n + i, 3 * n + i + 1);
  }
  return { pos, idx };
}

export function cylinder(rTop: number, rBottom: number, h: number, seg = 12): Geom {
  const s = Math.max(3, Math.round(seg));
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < s; i++) {
    const a = (i / s) * Math.PI * 2;
    pos.push(Math.cos(a) * rBottom, -h / 2, Math.sin(a) * rBottom);
  }
  for (let i = 0; i < s; i++) {
    const a = (i / s) * Math.PI * 2;
    pos.push(Math.cos(a) * rTop, h / 2, Math.sin(a) * rTop);
  }
  for (let i = 0; i < s; i++) {
    const j = (i + 1) % s;
    quad(idx, i, s + i, s + j, j);
  }
  const cb = pos.length / 3;
  pos.push(0, -h / 2, 0);
  const ct = cb + 1;
  pos.push(0, h / 2, 0);
  for (let i = 0; i < s; i++) {
    const j = (i + 1) % s;
    idx.push(cb, i, j);
    if (rTop > 1e-6) idx.push(ct, s + j, s + i);
  }
  return { pos, idx };
}

export function cylinderZ(rFront: number, rBack: number, length: number, seg = 12): Geom {
  const g = cylinder(rBack, rFront, length, seg);
  for (let i = 0; i < g.pos.length; i += 3) {
    const y = g.pos[i + 1]!;
    const z = g.pos[i + 2]!;
    g.pos[i + 1] = -z;
    g.pos[i + 2] = y;
  }
  return g;
}

export function cone(r: number, h: number, seg = 10): Geom {
  return cylinder(0, r, h, seg);
}

export function sphere(r: number, wseg = 12, hseg = 8): Geom {
  const w = Math.max(3, Math.round(wseg));
  const hs = Math.max(2, Math.round(hseg));
  const pos: number[] = [];
  const idx: number[] = [];
  for (let y = 0; y <= hs; y++) {
    const v = y / hs;
    const phi = v * Math.PI;
    for (let x = 0; x < w; x++) {
      const theta = (x / w) * Math.PI * 2;
      pos.push(-r * Math.cos(theta) * Math.sin(phi), r * Math.cos(phi), r * Math.sin(theta) * Math.sin(phi));
    }
  }
  for (let y = 0; y < hs; y++) {
    for (let x = 0; x < w; x++) {
      const a = y * w + x;
      const b = y * w + ((x + 1) % w);
      const c = (y + 1) * w + ((x + 1) % w);
      const d = (y + 1) * w + x;
      if (y !== 0) idx.push(a, d, b);
      if (y !== hs - 1) idx.push(b, d, c);
    }
  }
  return { pos, idx };
}

export function torus(radius: number, tube: number, radial = 8, tubular = 16): Geom {
  const rs = Math.max(3, Math.round(radial));
  const ts = Math.max(3, Math.round(tubular));
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j < rs; j++) {
    for (let i = 0; i < ts; i++) {
      const u = (i / ts) * Math.PI * 2;
      const v = (j / rs) * Math.PI * 2;
      pos.push((radius + tube * Math.cos(v)) * Math.cos(u), tube * Math.sin(v), (radius + tube * Math.cos(v)) * Math.sin(u));
    }
  }
  for (let j = 0; j < rs; j++) {
    for (let i = 0; i < ts; i++) {
      const a = j * ts + i;
      const b = j * ts + ((i + 1) % ts);
      const c = ((j + 1) % rs) * ts + ((i + 1) % ts);
      const d = ((j + 1) % rs) * ts + i;
      quad(idx, a, d, c, b);
    }
  }
  return { pos, idx };
}

export function capsule(r: number, h: number, seg = 10): Geom {
  const g = sphere(r, seg, Math.max(4, Math.round(seg / 2) * 2));
  for (let i = 0; i < g.pos.length; i += 3) g.pos[i + 1] = g.pos[i + 1]! + (g.pos[i + 1]! >= 0 ? h / 2 : -h / 2);
  return g;
}

export function wedge(sx: number, sy: number, sz: number): Geom {
  const x = sx / 2;
  const y = sy / 2;
  const z = sz / 2;
  const pos = [-x, -y, z, x, -y, z, x, y, z, -x, y, z, -x * 0.2, -y * 0.1, -z, x * 0.2, -y * 0.1, -z];
  const idx: number[] = [];
  quad(idx, 0, 1, 2, 3);
  quad(idx, 3, 2, 5, 4);
  quad(idx, 0, 4, 5, 1);
  idx.push(0, 3, 4, 1, 5, 2);
  return { pos, idx };
}

function signedArea(pts: readonly P2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function inTriangle(p: P2, a: P2, b: P2, c: P2): boolean {
  const d1 = (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
  const d2 = (p[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (p[1] - c[1]);
  const d3 = (p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1]);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

export function triangulate(input: readonly P2[]): number[] {
  const pts = input.slice();
  const order = pts.map((_, i) => i);
  if (signedArea(pts) < 0) order.reverse();
  const out: number[] = [];
  let guard = 0;
  while (order.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < order.length; i++) {
      const ia = order[(i + order.length - 1) % order.length]!;
      const ib = order[i]!;
      const ic = order[(i + 1) % order.length]!;
      const a = pts[ia]!;
      const b = pts[ib]!;
      const c = pts[ic]!;
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-12) continue;
      let inside = false;
      for (const j of order) {
        if (j === ia || j === ib || j === ic) continue;
        if (inTriangle(pts[j]!, a, b, c)) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      out.push(ia, ib, ic);
      order.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (order.length === 3) out.push(order[0]!, order[1]!, order[2]!);
  return out;
}

export function extrude(outline: readonly P2[], depth: number): Geom {
  const pts = outline.length >= 3 ? outline : ([[0, 0], [0.05, 0], [0, 0.05]] as P2[]);
  const n = pts.length;
  const ccw = signedArea(pts) >= 0;
  const pos: number[] = [];
  for (const [x, y] of pts) pos.push(x, y, depth / 2);
  for (const [x, y] of pts) pos.push(x, y, -depth / 2);
  const idx: number[] = [];
  const tri = triangulate(pts);
  for (let i = 0; i < tri.length; i += 3) {
    idx.push(tri[i]!, tri[i + 1]!, tri[i + 2]!);
    idx.push(n + tri[i]!, n + tri[i + 2]!, n + tri[i + 1]!);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (ccw) quad(idx, i, n + i, n + j, j);
    else quad(idx, i, j, n + j, n + i);
  }
  return { pos, idx };
}

export function tube(path: readonly [number, number, number][], r: number, seg = 8): Geom {
  const out: Geom = { pos: [], idx: [] };
  for (let k = 0; k + 1 < path.length; k++) {
    const a = path[k]!;
    const b = path[k + 1]!;
    const d: [number, number, number] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    if (len < 1e-6) continue;
    const g = cylinder(r, r, len, seg);
    const up: [number, number, number] = [d[0] / len, d[1] / len, d[2] / len];
    const ref: [number, number, number] = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const xa: [number, number, number] = [ref[1] * up[2] - ref[2] * up[1], ref[2] * up[0] - ref[0] * up[2], ref[0] * up[1] - ref[1] * up[0]];
    const xl = Math.hypot(xa[0], xa[1], xa[2]);
    xa[0] /= xl;
    xa[1] /= xl;
    xa[2] /= xl;
    const za: [number, number, number] = [xa[1] * up[2] - xa[2] * up[1], xa[2] * up[0] - xa[0] * up[2], xa[0] * up[1] - xa[1] * up[0]];
    const base = out.pos.length / 3;
    for (let i = 0; i < g.pos.length; i += 3) {
      const x = g.pos[i]!;
      const y = g.pos[i + 1]! + len / 2;
      const z = g.pos[i + 2]!;
      out.pos.push(a[0] + xa[0] * x + up[0] * y + za[0] * z, a[1] + xa[1] * x + up[1] * y + za[1] * z, a[2] + xa[2] * x + up[2] * y + za[2] * z);
    }
    for (const i of g.idx) out.idx.push(i + base);
  }
  return out;
}
