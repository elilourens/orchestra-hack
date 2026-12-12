import { type Box, type Mat4, type V3, determinant3, emptyBox, expandBox, transformPoint } from './math.ts';

export const ROLES = ['primary', 'secondary', 'accent', 'metal', 'brass', 'wood', 'leather', 'bone', 'fabric', 'glass', 'emissive', 'skin'] as const;
export type Role = (typeof ROLES)[number];

export function isRole(v: unknown): v is Role {
  return typeof v === 'string' && (ROLES as readonly string[]).includes(v);
}

export interface MaterialSpec {
  role: Role;
  color: string;
}

export interface Geom {
  pos: number[];
  idx: number[];
}

export interface Piece {
  mat: MaterialSpec;
  geom: Geom;
}

export function geomTris(g: Geom): number {
  return Math.floor(g.idx.length / 3);
}

export function transformGeom(g: Geom, m: Mat4): Geom {
  const pos: number[] = new Array<number>(g.pos.length);
  for (let i = 0; i < g.pos.length; i += 3) {
    const p = transformPoint(m, g.pos[i]!, g.pos[i + 1]!, g.pos[i + 2]!);
    pos[i] = p[0];
    pos[i + 1] = p[1];
    pos[i + 2] = p[2];
  }
  const idx = g.idx.slice();
  if (determinant3(m) < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1]!;
      idx[i + 1] = idx[i + 2]!;
      idx[i + 2] = t;
    }
  }
  return { pos, idx };
}

export function translateGeom(g: Geom, t: V3): void {
  for (let i = 0; i < g.pos.length; i += 3) {
    g.pos[i] = g.pos[i]! + t[0];
    g.pos[i + 1] = g.pos[i + 1]! + t[1];
    g.pos[i + 2] = g.pos[i + 2]! + t[2];
  }
}

export function scaleGeom(g: Geom, s: number): void {
  for (let i = 0; i < g.pos.length; i++) g.pos[i] = g.pos[i]! * s;
}

export function geomBox(g: Geom, into: Box = emptyBox()): Box {
  for (let i = 0; i < g.pos.length; i += 3) expandBox(into, [g.pos[i]!, g.pos[i + 1]!, g.pos[i + 2]!]);
  return into;
}

export function piecesBox(pieces: readonly Piece[]): Box {
  const b = emptyBox();
  for (const p of pieces) geomBox(p.geom, b);
  return b;
}

export function appendGeom(into: Geom, g: Geom): void {
  const base = into.pos.length / 3;
  for (const v of g.pos) into.pos.push(v);
  for (const i of g.idx) into.idx.push(i + base);
}

export function materialKey(m: MaterialSpec): string {
  return `${m.role}|${m.color.toLowerCase()}`;
}

export interface MaterialGroup {
  mat: MaterialSpec;
  geom: Geom;
}

export function mergeByMaterial(pieces: readonly Piece[]): MaterialGroup[] {
  const groups = new Map<string, MaterialGroup>();
  for (const p of pieces) {
    const key = materialKey(p.mat);
    let g = groups.get(key);
    if (!g) {
      g = { mat: { role: p.mat.role, color: p.mat.color.toLowerCase() }, geom: { pos: [], idx: [] } };
      groups.set(key, g);
    }
    appendGeom(g.geom, p.geom);
  }
  return [...groups.values()].filter(g => g.geom.idx.length > 0);
}

export function groupsTris(groups: readonly { geom: Geom }[]): number {
  let n = 0;
  for (const g of groups) n += geomTris(g.geom);
  return n;
}
