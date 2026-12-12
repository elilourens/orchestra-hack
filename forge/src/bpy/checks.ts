import { type AssetKind, CHARACTER_TRI_MAX, type WeaponAttach } from '@oh/shared';
import { glbJsonChunk, isGlb } from '../geometry/glb.ts';
import { forgeIO } from './post.ts';
import { threeLoad } from './three-load.mjs';

export const WEAPON_TRI_MIN = 2000;
export const WEAPON_TRI_MAX = 8000;
export const CHARACTER_TRI_MIN = 2000;
export const MAX_GLB_BYTES = 1_500_000;

export interface Inspection {
  bytes: number;
  tris: number;
  meshes: number;
  primitives: number;
  materials: number;
  textures: number;
  hasAtlas: boolean;
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  threeOk: boolean;
  threeError: string | null;
  extras: Record<string, unknown>;
}

export interface CheckIssue {
  code: 'load' | 'tris' | 'material' | 'bounds' | 'grip' | 'muzzle' | 'size' | 'metadata';
  detail: string;
  fatal: boolean;
}

export async function inspectGlb(bytes: Uint8Array): Promise<Inspection> {
  if (!isGlb(bytes)) throw new Error('not a GLB file');
  const doc = await (await forgeIO()).readBinary(bytes);
  const root = doc.getRoot();
  let tris = 0;
  let primitives = 0;
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      primitives++;
      const pos = prim.getAttribute('POSITION');
      const idx = prim.getIndices();
      if (prim.getMode() === 4 && pos) tris += (idx ? idx.getCount() : pos.getCount()) / 3;
    }
  }
  const materials = root.listMaterials();
  const hasAtlas = materials.length === 1 && materials[0]!.getBaseColorTexture() !== null;
  let threeOk = false;
  let threeError: string | null = null;
  let min: [number, number, number] = [0, 0, 0];
  let max: [number, number, number] = [0, 0, 0];
  try {
    const t = await threeLoad(bytes);
    threeOk = t.meshes > 0;
    if (!threeOk) threeError = 'three.js found no meshes';
    min = t.min;
    max = t.max;
  } catch (e) {
    threeError = (e as Error).message.slice(0, 200);
  }
  const node = root.listNodes().find(n => n.getMesh());
  return {
    bytes: bytes.length,
    tris: Math.round(tris),
    meshes: root.listMeshes().length,
    primitives,
    materials: materials.length,
    textures: root.listTextures().length,
    hasAtlas,
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    threeOk,
    threeError,
    extras: (node?.getExtras() ?? {}) as Record<string, unknown>,
  };
}

const DATE_LIKE = /(?:19|20)\d{2}[-/_.](?:0[1-9]|1[0-2])[-/_.](?:0[1-9]|[12]\d|3[01])/;

export function checkAsset(ins: Inspection, kind: AssetKind, attach: WeaponAttach | null): CheckIssue[] {
  const out: CheckIssue[] = [];
  const add = (code: CheckIssue['code'], detail: string, fatal: boolean): void => {
    out.push({ code, detail, fatal });
  };
  if (!ins.threeOk) add('load', `three.js could not load the GLB: ${ins.threeError ?? 'unknown error'}`, true);
  const [lo, hi] = kind === 'character' ? [CHARACTER_TRI_MIN, CHARACTER_TRI_MAX] : [WEAPON_TRI_MIN, WEAPON_TRI_MAX];
  if (ins.tris > hi) add('tris', `${ins.tris} triangles is over the ${hi} budget`, true);
  else if (ins.tris < lo) add('tris', `${ins.tris} triangles is under ${lo}: add more shape detail (bevels, rounder parts, more secondary parts)`, false);
  if (ins.materials !== 1) add('material', `${ins.materials} materials; exactly one baked atlas material is required`, true);
  else if (!ins.hasAtlas) add('material', 'the material has no baked base-colour atlas texture', true);
  if (ins.bytes > MAX_GLB_BYTES) add('size', `GLB is ${(ins.bytes / 1e6).toFixed(2)} MB, over ${(MAX_GLB_BYTES / 1e6).toFixed(1)} MB`, true);
  const [sx, sy, sz] = ins.size;
  if (kind === 'weapon') {
    if (sz < 0.15 || sz > 1.65) add('bounds', `weapon length ${sz.toFixed(2)} m is outside 0.15-1.6 m`, true);
    if (sx > Math.max(0.6, sz * 0.9)) add('bounds', `weapon is ${sx.toFixed(2)} m wide for a ${sz.toFixed(2)} m length: it should lie along the forward axis`, false);
    if (sy > Math.max(0.6, sz * 0.9)) add('bounds', `weapon is ${sy.toFixed(2)} m tall for a ${sz.toFixed(2)} m length: it should lie along the forward axis`, false);
    if (attach) {
      const [gx, gy, gz] = attach.grip;
      const outside = Math.max(ins.min[0] - gx, gx - ins.max[0], ins.min[1] - gy, gy - ins.max[1], ins.min[2] - gz, gz - ins.max[2], 0);
      if (outside > 0.03) add('grip', `grip point is ${(outside * 100).toFixed(0)} cm outside the model`, true);
      const mz = attach.muzzle[2];
      if (mz > -0.05) add('muzzle', 'the muzzle is not in front of the grip: the business end must point forward (+Y in the script)', true);
      else if (mz > ins.min[2] + Math.max(0.2, sz * 0.35)) add('muzzle', `the muzzle is ${((mz - ins.min[2]) * 100).toFixed(0)} cm behind the front of the model`, false);
      if (ins.max[2] > Math.max(0.6, sz * 0.75)) add('grip', `the model extends ${ins.max[2].toFixed(2)} m behind the grip`, false);
    }
  } else {
    if (sy < 1.6 || sy > 1.9) add('bounds', `character height ${sy.toFixed(2)} m is outside 1.6-1.9 m`, true);
    if (sx > 1.0) add('bounds', `character is ${sx.toFixed(2)} m wide; keep the arms within 0.9 m`, false);
    if (sz > 0.8) add('bounds', `character is ${sz.toFixed(2)} m deep; keep it within 0.6 m`, false);
    if (ins.min[1] < -0.02) add('bounds', 'parts reach below the ground plane', false);
  }
  return out;
}

export function checkMetadata(bytes: Uint8Array): CheckIssue[] {
  const json = glbJsonChunk(bytes) ?? '';
  return DATE_LIKE.test(json) ? [{ code: 'metadata', detail: 'GLB JSON contains a date-like string', fatal: true }] : [];
}

export function issueLines(issues: readonly CheckIssue[]): string[] {
  return issues.map(i => `${i.fatal ? 'must fix' : 'should fix'} (${i.code}): ${i.detail}`);
}
