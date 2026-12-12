import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { compose, type V3 } from '../geometry/math.ts';
import { type Geom, type MaterialSpec, type Piece, type Role, transformGeom } from '../geometry/mesh.ts';
import { box, chamferBox, cone, cylinder, cylinderZ, sphere, taperedBox, torus, wedge } from '../geometry/prims.ts';
import { readGlbPrimitives } from '../geometry/glb.ts';
import type { KitPart } from './manifest.ts';

export type RoleColor = (role: Role) => MaterialSpec;

export function rolesByWeight(part: KitPart): Role[] {
  const w = new Map<Role, number>();
  for (const m of part.materials) w.set(m.role, (w.get(m.role) ?? 0) + Math.max(1, m.tris));
  const out = [...w.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(e => e[0]);
  return out.length ? out : ['primary'];
}

function shear(g: Geom, sy: number, dz: number): Geom {
  for (let i = 0; i < g.pos.length; i += 3) {
    const t = 0.5 - (g.pos[i + 1]! + sy / 2) / sy;
    g.pos[i + 2] = g.pos[i + 2]! + t * dz;
  }
  return g;
}

function at(g: Geom, p: V3, rot: V3 = [0, 0, 0]): Geom {
  return transformGeom(g, compose(p, rot, [1, 1, 1]));
}

function longestAxis(s: V3): 0 | 1 | 2 {
  return s[0] >= s[1] && s[0] >= s[2] ? 0 : s[1] >= s[2] ? 1 : 2;
}

function cylAlong(axis: 0 | 1 | 2, r: number, length: number, seg: number): Geom {
  if (axis === 2) return cylinderZ(r, r, length, seg);
  const g = cylinder(r, r, length, seg);
  return axis === 0 ? at(g, [0, 0, 0], [0, 0, 90]) : g;
}

const has = (p: KitPart, ...words: string[]): boolean => {
  const text = `${p.id} ${p.desc} ${p.tags.join(' ')}`.toLowerCase();
  return words.some(w => text.includes(w));
};

export function proxyPieces(part: KitPart, color: RoleColor): Piece[] {
  const roles = rolesByWeight(part);
  const main = color(roles[0]!);
  const second = color(roles[1] ?? roles[0]!);
  const third = color(roles[2] ?? roles[1] ?? roles[0]!);
  const roleIf = (r: Role, fallback: MaterialSpec): MaterialSpec => (roles.includes(r) ? color(r) : fallback);
  const mn = part.bbox.min;
  const mx = part.bbox.max;
  const s: V3 = [Math.max(0.004, mx[0] - mn[0]), Math.max(0.004, mx[1] - mn[1]), Math.max(0.004, mx[2] - mn[2])];
  const c: V3 = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
  const seg = Math.max(8, Math.min(20, Math.round(Math.sqrt(part.tris))));
  const out: Piece[] = [];
  const add = (mat: MaterialSpec, geom: Geom): void => {
    out.push({ mat, geom });
  };
  switch (part.slot) {
    case 'body': {
      const upperH = s[1] * 0.6;
      add(main, at(chamferBox(s[0], upperH, s[2], Math.min(s[0], upperH) * 0.2), [c[0], mx[1] - upperH / 2, c[2]]));
      const lowLen = s[2] * 0.32;
      add(second, at(chamferBox(s[0] * 0.8, s[1] - upperH + 0.004, lowLen, s[0] * 0.15), [c[0], mn[1] + (s[1] - upperH) / 2, mx[2] - s[2] * 0.18 - lowLen / 2]));
      const r = Math.min(s[0], upperH) * 0.28;
      add(third, at(cylinderZ(r, r, Math.max(0.01, s[2] * 0.08), seg), [c[0], mx[1] - upperH / 2, mn[2] + s[2] * 0.04]));
      add(second, at(box(s[0] * 1.02, upperH * 0.18, s[2] * 0.5), [c[0], mx[1] - upperH * 0.55, c[2]]));
      break;
    }
    case 'complete': {
      if (has(part, 'sword', 'blade', 'dagger', 'knife', 'axe')) {
        add(main, at(wedge(Math.max(0.006, s[0] * 0.5), s[1], s[2] * 0.75), [c[0], c[1], mn[2] + s[2] * 0.375]));
        add(second, at(cylinderZ(s[1] * 0.25, s[1] * 0.25, s[2] * 0.25, seg), [c[0], c[1], mx[2] - s[2] * 0.125]));
        add(third, at(box(s[0], s[1] * 0.4, s[2] * 0.03), [c[0], c[1], mx[2] - s[2] * 0.25]));
      } else if (s[0] > s[2] * 0.6) {
        add(main, at(chamferBox(Math.min(s[0], 0.08), s[1] * 0.6, s[2], 0.01), [c[0], c[1], c[2]]));
        add(second, at(box(s[0], s[1] * 0.25, s[2] * 0.12), [c[0], c[1] + s[1] * 0.1, mn[2] + s[2] * 0.15]));
        add(third, at(box(Math.min(s[0], 0.04), s[1], s[2] * 0.15), [c[0], c[1], mx[2] - s[2] * 0.3]));
      } else if (has(part, 'staff', 'wand', 'arrow')) {
        add(main, at(cylAlong(longestAxis(s), Math.min(s[0], s[1], s[2]) * 0.3 + 0.004, Math.max(s[0], s[1], s[2]), seg), c));
        add(second, at(sphere(Math.min(s[0], s[1]) * 0.45, 10, 6), [c[0], c[1], mn[2] + Math.min(s[0], s[1]) * 0.45]));
      } else {
        add(main, at(chamferBox(s[0], s[1], s[2], Math.min(s[0], s[1]) * 0.15), c));
      }
      break;
    }
    case 'barrel': {
      const r = Math.min(s[0], s[1]) / 2;
      if (has(part, 'gatling', 'cluster')) {
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          add(main, at(cylinderZ(r * 0.28, r * 0.28, s[2], 8), [c[0] + Math.cos(a) * r * 0.62, c[1] + Math.sin(a) * r * 0.62, c[2]]));
        }
        add(second, at(cylinderZ(r, r, s[2] * 0.1, seg), [c[0], c[1], mx[2] - s[2] * 0.1]));
      } else if (has(part, 'bell', 'flared', 'trumpet')) {
        add(main, at(cylinderZ(r, r * 0.4, s[2], seg), c));
      } else {
        add(main, at(cylinderZ(r * 0.85, r * 0.85, s[2], seg), c));
        add(second, at(cylinderZ(r, r, Math.max(0.006, s[2] * 0.08), seg), [c[0], c[1], mn[2] + s[2] * 0.04]));
        add(second, at(box(s[0] * 0.6, s[1] * 0.3, s[2] * 0.5), [c[0], mn[1] + s[1] * 0.15, c[2] + s[2] * 0.2]));
      }
      break;
    }
    case 'muzzle': {
      if (has(part, 'jaw', 'snout', 'head', 'croc', 'wyvern')) {
        add(main, at(taperedBox(s[0], s[1], s[2], 0.45, 0.55), c));
        const teeth = roleIf('bone', third);
        const n = 5;
        for (let i = 0; i < n; i++) {
          const z = mn[2] + s[2] * (0.15 + (0.7 * i) / (n - 1));
          for (const side of [-1, 1]) add(teeth, at(cone(Math.min(s[0], s[1]) * 0.08, s[1] * 0.3, 6), [c[0] + side * s[0] * 0.3, mn[1] + s[1] * 0.12, z], [180, 0, 0]));
        }
      } else {
        const r = Math.min(s[0], s[1]) / 2;
        add(main, at(cylinderZ(r, r, s[2], seg), c));
        add(second, at(cylinderZ(r * 1.04, r * 1.04, s[2] * 0.15, seg), [c[0], c[1], mn[2] + s[2] * 0.075]));
      }
      break;
    }
    case 'grip': {
      const d = Math.min(s[2], Math.max(0.02, s[1] * 0.45));
      add(main, at(shear(chamferBox(s[0], s[1], d, s[0] * 0.25), s[1], s[2] - d), c));
      break;
    }
    case 'stock': {
      add(main, at(taperedBox(s[0], s[1], s[2], 0.45), c));
      add(second, at(box(s[0] * 1.04, s[1] * 0.9, s[2] * 0.06), [c[0], c[1], mx[2] - s[2] * 0.03]));
      break;
    }
    case 'mag': {
      if (has(part, 'drum')) add(main, at(cylinderZ(Math.min(s[0], s[1]) / 2, Math.min(s[0], s[1]) / 2, s[2], seg), c));
      else add(main, at(shear(box(s[0], s[1], Math.min(s[2], s[1] * 0.6)), s[1], -(s[2] - Math.min(s[2], s[1] * 0.6))), c));
      break;
    }
    case 'sight': {
      if (s[2] > 1.6 * Math.max(s[0], s[1])) {
        const r = Math.min(s[0], s[1] * 0.7) / 2;
        add(main, at(cylinderZ(r, r, s[2] * 0.9, seg), [c[0], mx[1] - r, c[2]]));
        add(second, at(box(s[0] * 0.5, s[1] - 2 * r + 0.004, s[2] * 0.35), [c[0], mn[1] + (s[1] - 2 * r) / 2, c[2]]));
        add(roleIf('glass', third), at(cylinderZ(r * 0.8, r * 0.8, 0.004, seg), [c[0], mx[1] - r, mn[2] + 0.002 + s[2] * 0.05]));
      } else {
        add(main, at(box(s[0], s[1] * 0.55, s[2]), [c[0], mn[1] + s[1] * 0.275, c[2]]));
        add(second, at(box(s[0] * 0.25, s[1] * 0.45, s[2] * 0.3), [c[0], mx[1] - s[1] * 0.225, c[2]]));
      }
      break;
    }
    case 'handle': {
      const ax = longestAxis(s);
      add(main, at(cylAlong(ax, Math.min(...s.filter((_, i) => i !== ax)) / 2, s[ax], seg), c));
      break;
    }
    case 'shield': {
      add(main, at(cylinderZ(Math.min(s[0], s[1]) / 2, Math.min(s[0], s[1]) / 2, s[2] * 0.6, seg), c));
      add(second, at(sphere(Math.min(s[0], s[1]) * 0.12, 8, 6), [c[0], c[1], mn[2] + s[2] * 0.2]));
      break;
    }
    case 'head':
    case 'front':
    case 'accessory': {
      add(main, at(chamferBox(s[0], s[1], s[2], Math.min(s[0], s[1], s[2]) * 0.2), c));
      break;
    }
    default: {
      decoPieces(part, s, c, seg, main, second, third, add);
    }
  }
  return out;
}

function decoPieces(part: KitPart, s: V3, c: V3, seg: number, main: MaterialSpec, second: MaterialSpec, third: MaterialSpec, add: (m: MaterialSpec, g: Geom) => void): void {
  const ax = longestAxis(s);
  const minor = Math.min(s[0], s[1], s[2]);
  if (has(part, 'gear')) {
    if (has(part, 'cluster')) {
      const r = Math.min(s[0], s[2] / 2) / 2;
      for (const dz of [-1, 0, 1]) add(dz === 0 ? second : main, at(cylinder(r, r, s[1], seg), [c[0], c[1], c[2] + dz * (s[2] / 2 - r)]));
    } else {
      const r = Math.min(s[0], s[2]) / 2;
      add(main, at(cylinder(r * 0.82, r * 0.82, s[1], seg), c));
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        add(main, at(box(r * 0.3, s[1], r * 0.18), [c[0] + Math.cos(a) * r * 0.85, c[1], c[2] + Math.sin(a) * r * 0.85], [0, (-a * 180) / Math.PI, 0]));
      }
      add(second, at(cylinder(r * 0.25, r * 0.25, s[1] * 1.1, 8), c));
    }
    return;
  }
  if (has(part, 'crystal', 'shard')) {
    const n = has(part, 'cluster') ? 4 : 1;
    for (let i = 0; i < n; i++) {
      const w = Math.min(s[0], s[2]) / (n > 1 ? 2.2 : 1);
      const dx = n > 1 ? (i % 2 === 0 ? -1 : 1) * (s[0] / 2 - w / 2) * (i < 2 ? 1 : 0.2) : 0;
      const h = s[1] * (n > 1 ? 0.6 + 0.4 * ((i + 1) / n) : 1);
      add(main, at(cone(w / 2, h / 2, 6), [c[0] + dx, part.bbox.min[1] + h * 0.75, c[2]]));
      add(main, at(cone(w / 2, h / 2, 6), [c[0] + dx, part.bbox.min[1] + h * 0.25, c[2]], [180, 0, 0]));
    }
    return;
  }
  if (has(part, 'spike', 'teeth', 'horn', 'nails', 'tooth')) {
    const n = has(part, 'row', 'bundle') ? Math.max(3, Math.round(s[2] / Math.max(0.012, s[0] * 1.5))) : 1;
    const along = n > 1 ? 2 : ax === 1 ? 2 : ax;
    for (let i = 0; i < Math.min(n, 8); i++) {
      const t = n > 1 ? -0.5 + (i + 0.5) / Math.min(n, 8) : 0;
      const p: V3 = [c[0], c[1], c[2]];
      p[along] = p[along]! + t * s[along]!;
      const r = Math.max(0.003, (n > 1 ? Math.min(s[0], s[along]! / Math.min(n, 8)) : Math.min(s[0], s[2])) / 2);
      add(main, at(cone(r, s[1], 6), p));
    }
    return;
  }
  if (has(part, 'wing', 'membrane')) {
    add(main, at(box(Math.max(0.004, s[0] * 0.25), s[1], s[2]), c));
    add(second, at(cylinder(minor * 0.3 + 0.004, minor * 0.3 + 0.004, s[1], 6), [c[0], c[1], part.bbox.max[2] - 0.01]));
    return;
  }
  if (has(part, 'plate', 'scrap')) {
    add(main, at(box(s[0], s[1], s[2]), c));
    add(second, at(box(s[0] * 0.15, s[1] * 1.2, s[2] * 0.15), [c[0] + s[0] * 0.3, c[1], c[2] + s[2] * 0.3]));
    return;
  }
  if (has(part, 'skull')) {
    add(main, at(sphere(Math.min(s[0], s[1], s[2]) / 2, 10, 8), c));
    return;
  }
  if (has(part, 'wheel', 'valve', 'gauge', 'coil')) {
    const r = Math.max(s[0], s[2]) / 2;
    if (has(part, 'coil')) {
      add(main, at(torus(Math.min(s[0], s[1]) * 0.38, Math.min(s[0], s[1]) * 0.12, 6, seg), c, [90, 0, 0]));
      add(color2(second, third), at(cylinderZ(Math.min(s[0], s[1]) * 0.3, Math.min(s[0], s[1]) * 0.3, s[2], seg), c));
    } else if (has(part, 'gauge')) {
      add(main, at(cylinderZ(Math.min(s[0], s[1]) / 2, Math.min(s[0], s[1]) / 2, s[2], seg), c));
      add(third, at(cylinderZ(Math.min(s[0], s[1]) * 0.4, Math.min(s[0], s[1]) * 0.4, s[2] * 0.2, seg), [c[0], c[1], part.bbox.max[2]]));
    } else {
      add(main, at(torus(r * 0.8, r * 0.18, 6, seg), [c[0], part.bbox.max[1] - r * 0.18, c[2]]));
      add(second, at(cylinder(r * 0.12, r * 0.12, s[1], 6), c));
    }
    return;
  }
  if (has(part, 'pipe', 'tank', 'boiler', 'cell', 'bolt', 'fins', 'rope', 'grenade', 'trigger')) {
    const r = Math.min(...s.filter((_, i) => i !== ax)) / 2;
    add(main, at(cylAlong(ax, r, s[ax], seg), c));
    if (s[ax] > r * 4) {
      const p: V3 = [c[0], c[1], c[2]];
      p[ax] = p[ax]! + s[ax] * 0.35;
      add(second, at(cylAlong(ax, r * 1.08, s[ax] * 0.08, seg), p));
    }
    return;
  }
  add(main, at(chamferBox(s[0], s[1], s[2], minor * 0.2), c));
}

function color2(a: MaterialSpec, b: MaterialSpec): MaterialSpec {
  return a.role === 'emissive' ? a : b.role === 'emissive' ? b : a;
}

const realCache = new Map<string, Promise<{ name: string; pos: number[]; idx: number[] }[]>>();

export function kitPartFile(kitDir: string, part: KitPart): string {
  return join(kitDir, part.file);
}

export function hasRealPart(kitDir: string | null, part: KitPart): boolean {
  return !!kitDir && existsSync(kitPartFile(kitDir, part));
}

export async function realPieces(kitDir: string, part: KitPart, slotMat: (slotName: string) => MaterialSpec): Promise<Piece[]> {
  const file = kitPartFile(kitDir, part);
  let p = realCache.get(file);
  if (!p) {
    p = readFile(file).then(async buf => (await readGlbPrimitives(new Uint8Array(buf))).map(x => ({ name: x.materialName, pos: x.pos, idx: x.idx })));
    realCache.set(file, p);
    p.catch(() => realCache.delete(file));
  }
  const prims = await p;
  return prims.map(x => ({ mat: slotMat(x.name), geom: { pos: x.pos.slice(), idx: x.idx.slice() } }));
}
