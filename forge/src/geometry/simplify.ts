import { MeshoptSimplifier } from 'meshoptimizer';
import type { Geom, MaterialGroup } from './mesh.ts';
import { geomTris, groupsTris } from './mesh.ts';

export function weld(g: Geom, eps = 1e-5): Geom {
  const map = new Map<string, number>();
  const remap: number[] = new Array<number>(g.pos.length / 3);
  const pos: number[] = [];
  for (let i = 0; i < g.pos.length / 3; i++) {
    const key = `${Math.round(g.pos[i * 3]! / eps)},${Math.round(g.pos[i * 3 + 1]! / eps)},${Math.round(g.pos[i * 3 + 2]! / eps)}`;
    let j = map.get(key);
    if (j === undefined) {
      j = pos.length / 3;
      map.set(key, j);
      pos.push(g.pos[i * 3]!, g.pos[i * 3 + 1]!, g.pos[i * 3 + 2]!);
    }
    remap[i] = j;
  }
  const idx: number[] = [];
  for (let i = 0; i + 2 < g.idx.length; i += 3) {
    const a = remap[g.idx[i]!]!;
    const b = remap[g.idx[i + 1]!]!;
    const c = remap[g.idx[i + 2]!]!;
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  return { pos, idx };
}

export function compact(g: Geom): Geom {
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

export async function simplifyGeom(input: Geom, targetTris: number): Promise<Geom> {
  const g = weld(input);
  if (geomTris(g) <= targetTris) return g;
  await MeshoptSimplifier.ready;
  const positions = new Float32Array(g.pos);
  const indices = new Uint32Array(g.idx);
  const targetIdx = Math.max(3, Math.floor(targetTris) * 3);
  let [out] = MeshoptSimplifier.simplify(indices, positions, 3, targetIdx, 0.08, []);
  if (out.length > targetIdx) [out] = MeshoptSimplifier.simplify(indices, positions, 3, targetIdx, 0.5, []);
  if (out.length > targetIdx) [out] = MeshoptSimplifier.simplifySloppy(indices, positions, 3, null, targetIdx, 1);
  return compact({ pos: g.pos, idx: Array.from(out) });
}

export async function decimateGroups(groups: readonly MaterialGroup[], targetTris: number): Promise<MaterialGroup[]> {
  const total = groupsTris(groups);
  if (total <= targetTris) return groups.slice();
  const out: MaterialGroup[] = [];
  const ratio = targetTris / total;
  for (const g of groups) {
    const t = geomTris(g.geom);
    const want = Math.max(2, Math.floor(t * ratio * 0.98));
    out.push({ mat: g.mat, geom: t <= want ? g.geom : await simplifyGeom(g.geom, want) });
  }
  if (groupsTris(out) > targetTris) {
    const again: MaterialGroup[] = [];
    const r2 = targetTris / groupsTris(out);
    for (const g of out) again.push({ mat: g.mat, geom: await simplifyGeom(g.geom, Math.max(1, Math.floor(geomTris(g.geom) * r2 * 0.9))) });
    return again.filter(g => g.geom.idx.length > 0);
  }
  return out.filter(g => g.geom.idx.length > 0);
}
