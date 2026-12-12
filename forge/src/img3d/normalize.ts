import type { WeaponClass } from '@oh/shared';
import { readGlbPrimitives, type ReadPrimitive } from '../geometry/glb.ts';
import { hexToRgb, linearToSrgb, rgbToHex } from '../geometry/color.ts';
import type { Geom, MaterialGroup, Piece, Role } from '../geometry/mesh.ts';
import { decodePng, type DecodedImage } from '../geometry/png.ts';
import { decimateGroups } from '../geometry/simplify.ts';

export const IMG3D_LENGTHS: Record<WeaponClass, [number, number]> = {
  pistol: [0.3, 0.7],
  smg: [0.55, 0.65],
  rifle: [0.95, 0.64],
  shotgun: [1.0, 0.62],
  sniper: [1.2, 0.6],
  launcher: [1.2, 0.5],
};

const CLUSTER_ROLES: Role[] = ['primary', 'secondary', 'accent', 'metal', 'bone', 'wood'];

export interface NormalizeOptions {
  weaponClass: WeaponClass;
  targetTris: number;
  maxColors?: number;
  tint?: string;
}

export interface NormalizedMesh {
  pieces: Piece[];
  trisBefore: number;
  pose: string;
}

function sampleTexture(img: DecodedImage, u: number, v: number): [number, number, number] {
  const uu = ((u % 1) + 1) % 1;
  const vv = ((v % 1) + 1) % 1;
  const x = Math.min(img.width - 1, Math.floor(uu * img.width));
  const y = Math.min(img.height - 1, Math.floor(vv * img.height));
  const i = (y * img.width + x) * 4;
  return [img.rgba[i]! / 255, img.rgba[i + 1]! / 255, img.rgba[i + 2]! / 255];
}

function vertexColors(p: ReadPrimitive): number[] {
  const n = p.pos.length / 3;
  const out = new Array<number>(n * 3);
  const base = [linearToSrgb(p.baseColor[0]), linearToSrgb(p.baseColor[1]), linearToSrgb(p.baseColor[2])];
  const img = p.texture && p.texture.mime === 'image/png' ? decodePng(p.texture.data) : null;
  for (let i = 0; i < n; i++) {
    let c: number[] = base;
    if (p.colors) c = [linearToSrgb(p.colors[i * 3]!) * base[0]!, linearToSrgb(p.colors[i * 3 + 1]!) * base[1]!, linearToSrgb(p.colors[i * 3 + 2]!) * base[2]!];
    else if (img && p.uvs) {
      const t = sampleTexture(img, p.uvs[i * 2]!, p.uvs[i * 2 + 1]!);
      c = [t[0] * base[0]!, t[1] * base[1]!, t[2] * base[2]!];
    }
    out[i * 3] = c[0]!;
    out[i * 3 + 1] = c[1]!;
    out[i * 3 + 2] = c[2]!;
  }
  return out;
}

interface Soup {
  pos: number[];
  idx: number[];
  faceColor: number[];
}

function soupOf(prims: readonly ReadPrimitive[]): Soup {
  const pos: number[] = [];
  const idx: number[] = [];
  const faceColor: number[] = [];
  for (const p of prims) {
    const base = pos.length / 3;
    const vc = vertexColors(p);
    for (const v of p.pos) pos.push(v);
    for (let i = 0; i + 2 < p.idx.length; i += 3) {
      const a = p.idx[i]!;
      const b = p.idx[i + 1]!;
      const c = p.idx[i + 2]!;
      idx.push(a + base, b + base, c + base);
      for (let k = 0; k < 3; k++) faceColor.push((vc[a * 3 + k]! + vc[b * 3 + k]! + vc[c * 3 + k]!) / 3);
    }
  }
  return { pos, idx, faceColor };
}

function kmeans(colors: number[], k: number): { centers: number[][]; label: Int32Array } {
  const n = colors.length / 3;
  const label = new Int32Array(n);
  if (n === 0) return { centers: [], label };
  const stride = Math.max(1, Math.floor(n / 4000));
  const sample: number[] = [];
  for (let i = 0; i < n; i += stride) sample.push(i);
  const dist = (i: number, c: number[]): number => (colors[i * 3]! - c[0]!) ** 2 + (colors[i * 3 + 1]! - c[1]!) ** 2 + (colors[i * 3 + 2]! - c[2]!) ** 2;
  const mean = [0, 0, 0];
  for (const i of sample) for (let q = 0; q < 3; q++) mean[q]! += colors[i * 3 + q]! / sample.length;
  const centers: number[][] = [mean];
  while (centers.length < k) {
    let best = -1;
    let bestD = 0.0025;
    for (const i of sample) {
      const d = Math.min(...centers.map(c => dist(i, c)));
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best < 0) break;
    centers.push([colors[best * 3]!, colors[best * 3 + 1]!, colors[best * 3 + 2]!]);
  }
  for (let iter = 0; iter < 8; iter++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      let bi = 0;
      let bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = dist(i, centers[c]!);
        if (d < bd) {
          bd = d;
          bi = c;
        }
      }
      label[i] = bi;
      const s = sums[bi]!;
      s[0]! += colors[i * 3]!;
      s[1]! += colors[i * 3 + 1]!;
      s[2]! += colors[i * 3 + 2]!;
      s[3]! += 1;
    }
    for (let c = 0; c < centers.length; c++) {
      const s = sums[c]!;
      if (s[3]! > 0) centers[c] = [s[0]! / s[3]!, s[1]! / s[3]!, s[2]! / s[3]!];
    }
  }
  return { centers, label };
}

function axisExtent(pos: number[], axis: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = axis; i < pos.length; i += 3) {
    const v = pos[i]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

function sliceArea(pos: number[], f: number, a: number, b: number, from: number, to: number): number {
  let alo = Infinity;
  let ahi = -Infinity;
  let blo = Infinity;
  let bhi = -Infinity;
  let count = 0;
  for (let i = 0; i < pos.length; i += 3) {
    const v = pos[i + f]!;
    if (v < from || v > to) continue;
    count++;
    alo = Math.min(alo, pos[i + a]!);
    ahi = Math.max(ahi, pos[i + a]!);
    blo = Math.min(blo, pos[i + b]!);
    bhi = Math.max(bhi, pos[i + b]!);
  }
  return count ? (ahi - alo) * (bhi - blo) : Infinity;
}

export function orientSoup(pos: number[], idx: number[], weaponClass: WeaponClass): { pos: number[]; idx: number[]; pose: string } {
  const ext = [0, 1, 2].map(a => axisExtent(pos, a));
  const size = ext.map(e => e[1] - e[0]);
  const order = [0, 1, 2].sort((x, y) => size[y]! - size[x]!);
  const f = order[0]!;
  const u = order[1]!;
  const s = order[2]!;
  const [flo, fhi] = ext[f]!;
  const slice = (fhi - flo) * 0.12;
  const areaLo = sliceArea(pos, f, u, s, flo, flo + slice);
  const areaHi = sliceArea(pos, f, u, s, fhi - slice, fhi);
  const muzzleAtLo = areaLo <= areaHi;
  let cu = 0;
  let wsum = 0;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = idx[i]! * 3;
    const b = idx[i + 1]! * 3;
    const c = idx[i + 2]! * 3;
    const e1 = [pos[b]! - pos[a]!, pos[b + 1]! - pos[a + 1]!, pos[b + 2]! - pos[a + 2]!];
    const e2 = [pos[c]! - pos[a]!, pos[c + 1]! - pos[a + 1]!, pos[c + 2]! - pos[a + 2]!];
    const area = Math.hypot(e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!) / 2;
    cu += ((pos[a + u]! + pos[b + u]! + pos[c + u]!) / 3) * area;
    wsum += area;
  }
  const centerU = (ext[u]![0] + ext[u]![1]) / 2;
  const upSign = wsum > 0 && cu / wsum < centerU ? -1 : 1;
  const zAxis = [0, 0, 0];
  zAxis[f] = muzzleAtLo ? 1 : -1;
  const yAxis = [0, 0, 0];
  yAxis[u] = upSign;
  const xAxis = [yAxis[1]! * zAxis[2]! - yAxis[2]! * zAxis[1]!, yAxis[2]! * zAxis[0]! - yAxis[0]! * zAxis[2]!, yAxis[0]! * zAxis[1]! - yAxis[1]! * zAxis[0]!];
  const len = Math.max(1e-6, size[f]!);
  const [target, frontFrac] = IMG3D_LENGTHS[weaponClass];
  const k = target / len;
  const out = new Array<number>(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const p = [pos[i]!, pos[i + 1]!, pos[i + 2]!];
    out[i] = (p[0]! * xAxis[0]! + p[1]! * xAxis[1]! + p[2]! * xAxis[2]!) * k;
    out[i + 1] = (p[0]! * yAxis[0]! + p[1]! * yAxis[1]! + p[2]! * yAxis[2]!) * k;
    out[i + 2] = (p[0]! * zAxis[0]! + p[1]! * zAxis[1]! + p[2]! * zAxis[2]!) * k;
  }
  const [xlo, xhi] = axisExtent(out, 0);
  const [ylo, yhi] = axisExtent(out, 1);
  const [zlo] = axisExtent(out, 2);
  const grip = [(xlo + xhi) / 2, ylo + (yhi - ylo) * 0.35, zlo + target * frontFrac];
  for (let i = 0; i < out.length; i += 3) {
    out[i] = out[i]! - grip[0]!;
    out[i + 1] = out[i + 1]! - grip[1]!;
    out[i + 2] = out[i + 2]! - grip[2]!;
  }
  const names = ['x', 'y', 'z'];
  return { pos: out, idx, pose: `forward ${muzzleAtLo ? '-' : '+'}${names[f]} (narrow end), up ${upSign > 0 ? '+' : '-'}${names[u]}, scale ${k.toFixed(3)}` };
}

export async function normalizeGlb(bytes: Uint8Array, o: NormalizeOptions): Promise<NormalizedMesh> {
  const prims = await readGlbPrimitives(bytes);
  const soup = soupOf(prims);
  const trisBefore = soup.idx.length / 3;
  if (trisBefore === 0) throw new Error('the generated GLB has no triangles');
  const oriented = orientSoup(soup.pos, soup.idx, o.weaponClass);
  let colors = soup.faceColor;
  let spread = 0;
  for (let i = 0; i < colors.length; i += 3) spread = Math.max(spread, Math.max(colors[i]!, colors[i + 1]!, colors[i + 2]!) - Math.min(colors[i]!, colors[i + 1]!, colors[i + 2]!));
  if (spread < 0.06 && o.tint) {
    const t = hexToRgb(o.tint);
    colors = colors.map((v, i) => v * t[i % 3]!);
  }
  const { centers, label } = kmeans(colors, Math.max(1, Math.min(6, o.maxColors ?? 5)));
  const counts = centers.map((_, c) => label.reduce((n, l) => n + (l === c ? 1 : 0), 0));
  const rank = centers.map((_, c) => c).sort((a, b) => counts[b]! - counts[a]!);
  const groups: MaterialGroup[] = [];
  for (let r = 0; r < rank.length; r++) {
    const c = rank[r]!;
    const geom: Geom = { pos: oriented.pos, idx: [] };
    for (let i = 0; i < label.length; i++) if (label[i] === c) geom.idx.push(oriented.idx[i * 3]!, oriented.idx[i * 3 + 1]!, oriented.idx[i * 3 + 2]!);
    if (!geom.idx.length) continue;
    groups.push({ mat: { role: CLUSTER_ROLES[r] ?? 'primary', color: rgbToHex(centers[c]!) }, geom: compactGeom(geom) });
  }
  const decimated = await decimateGroups(groups, o.targetTris);
  return { pieces: decimated.map(g => ({ mat: g.mat, geom: g.geom })), trisBefore, pose: oriented.pose };
}

function compactGeom(g: Geom): Geom {
  const remap = new Map<number, number>();
  const pos: number[] = [];
  const idx: number[] = [];
  for (const i of g.idx) {
    let j = remap.get(i);
    if (j === undefined) {
      j = pos.length / 3;
      remap.set(i, j);
      pos.push(g.pos[i * 3]!, g.pos[i * 3 + 1]!, g.pos[i * 3 + 2]!);
    }
    idx.push(j);
  }
  return { pos, idx };
}
