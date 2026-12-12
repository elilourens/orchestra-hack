import { type Document, Logger, NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { clearNodeParent, clearNodeTransform, dedup, meshopt, prune, transformMesh } from '@gltf-transform/functions';
import { type AssetKind, type WeaponAttach, type WeaponClass, STAND_HEIGHT } from '@oh/shared';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { GLB_GENERATOR } from '../geometry/glb.ts';
import { CLASS_LENGTH } from '../kit/fit.ts';

export type V3 = [number, number, number];

let io: NodeIO | null = null;

export async function forgeIO(): Promise<NodeIO> {
  if (io) return io;
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.ERROR))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  return io;
}

export function blenderToGltf(v: readonly number[]): V3 {
  return [v[0] ?? 0, v[2] ?? 0, -(v[1] ?? 0)];
}

const r4 = (v: number): number => Math.round(v * 1e4) / 1e4;

export interface PostOptions {
  kind: AssetKind;
  name: string;
  weaponClass?: WeaponClass;
  sockets?: Record<string, readonly number[]>;
  lengthRange?: [number, number];
  heightTarget?: number;
  compress?: boolean;
}

export interface PostResult {
  glb: Uint8Array;
  tris: number;
  size: V3;
  min: V3;
  max: V3;
  attach: WeaponAttach;
  sockets: Record<string, V3>;
  height: number;
  scale: number;
  notes: string[];
}

interface Soup {
  min: V3;
  max: V3;
  front: V3;
  tris: number;
}

function soupOf(doc: Document): Soup {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  const pts: V3[] = [];
  let tris = 0;
  const el: number[] = [0, 0, 0];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const idx = prim.getIndices();
      tris += prim.getMode() === 4 ? (idx ? idx.getCount() : pos.getCount()) / 3 : 0;
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, el);
        const p: V3 = [el[0]!, el[1]!, el[2]!];
        pts.push(p);
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k]!, p[k]!);
          max[k] = Math.max(max[k]!, p[k]!);
        }
      }
    }
  }
  if (!pts.length) throw new Error('the GLB has no vertices');
  const near = pts.filter(p => p[2] < min[2] + 0.02);
  const front: V3 = [near.reduce((a, p) => a + p[0], 0) / near.length, near.reduce((a, p) => a + p[1], 0) / near.length, min[2]];
  return { min, max, front, tris: Math.round(tris) };
}

function bakeNodes(doc: Document): void {
  for (const scene of doc.getRoot().listScenes()) {
    const visit = (n: ReturnType<Document['createNode']>): void => {
      for (const c of n.listChildren()) visit(c);
      if (n.getParentNode()) clearNodeParent(n);
    };
    for (const n of scene.listChildren()) visit(n);
  }
  for (const n of doc.getRoot().listNodes()) if (n.getMesh()) clearNodeTransform(n);
}

function stripMetadata(doc: Document, name: string, kind: AssetKind): void {
  const root = doc.getRoot();
  const asset = root.getAsset();
  asset.generator = GLB_GENERATOR;
  delete asset.copyright;
  delete asset.extras;
  root.setExtras({});
  for (const p of [...root.listScenes(), ...root.listMaterials(), ...root.listTextures(), ...root.listMeshes(), ...root.listAccessors(), ...root.listBuffers()]) p.setExtras({});
  root.listMaterials().forEach((m, i) => m.setName(i === 0 ? `${kind}_atlas` : `${kind}_mat_${i}`));
  root.listTextures().forEach((t, i) => {
    t.setName(`${kind}_tex_${i}`);
    t.setURI('');
  });
  root.listMeshes().forEach((m, i) => m.setName(i === 0 ? kind : `${kind}_${i}`));
  root.listBuffers().forEach(b => b.setURI(''));
  root.listScenes().forEach(s => s.setName(kind));
  const safe = name.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 40) || kind;
  root.listNodes().forEach((n, i) => {
    n.setExtras({});
    n.setName(i === 0 ? safe : `${safe}_${i}`);
  });
}

export async function optimizeDoc(doc: Document): Promise<void> {
  await doc.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE, PropertyType.MATERIAL] }),
    prune({ keepAttributes: false, keepLeaves: false, keepSolidTextures: true }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
}

function clampInto(p: V3, min: V3, max: V3): V3 {
  return [Math.min(max[0], Math.max(min[0], p[0])), Math.min(max[1], Math.max(min[1], p[1])), Math.min(max[2], Math.max(min[2], p[2]))];
}

export async function postprocessGlb(bytes: Uint8Array, o: PostOptions): Promise<PostResult> {
  const nio = await forgeIO();
  const doc = await nio.readBinary(bytes);
  bakeNodes(doc);
  const notes: string[] = [];
  const before = soupOf(doc);
  const sockets: Record<string, V3> = {};
  for (const [k, v] of Object.entries(o.sockets ?? {})) if (Array.isArray(v) && v.length >= 3 && v.every(x => Number.isFinite(x))) sockets[k] = blenderToGltf(v);
  let offset: V3;
  let scale = 1;
  if (o.kind === 'weapon') {
    const gripRaw = sockets.grip ?? [0, 0, 0];
    const grip = clampInto(gripRaw, before.min, before.max);
    if (!sockets.grip) notes.push('no grip socket; the origin is used');
    else if (Math.hypot(grip[0] - gripRaw[0], grip[1] - gripRaw[1], grip[2] - gripRaw[2]) > 0.03) notes.push('grip socket was outside the model; clamped');
    offset = [-grip[0], -grip[1], -grip[2]];
    const len = before.max[2] - before.min[2];
    const [lo, hi] = o.lengthRange ?? (o.weaponClass ? CLASS_LENGTH[o.weaponClass] : [0.15, 1.6]);
    if (len > 0 && (len < lo || len > hi)) {
      const target = Math.min(hi, Math.max(lo, len));
      scale = target / len;
      notes.push(`length ${len.toFixed(2)} m rescaled to ${target.toFixed(2)} m`);
    }
  } else {
    const height = before.max[1] - before.min[1];
    const target = o.heightTarget ?? STAND_HEIGHT - 0.03;
    if (height > 0 && Math.abs(height - target) > 0.02) {
      scale = target / height;
      if (Math.abs(height - target) > 0.15) notes.push(`height ${height.toFixed(2)} m rescaled to ${target.toFixed(2)} m`);
    }
    offset = [-(before.min[0] + before.max[0]) / 2, -before.min[1], -(before.min[2] + before.max[2]) / 2];
  }
  const tx = (p: V3): V3 => [r4((p[0] + offset[0]) * scale), r4((p[1] + offset[1]) * scale), r4((p[2] + offset[2]) * scale)];
  const m = [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, offset[0] * scale, offset[1] * scale, offset[2] * scale, 1];
  for (const mesh of doc.getRoot().listMeshes()) transformMesh(mesh, m as unknown as Parameters<typeof transformMesh>[1]);
  const after = soupOf(doc);
  const outSockets: Record<string, V3> = {};
  for (const [k, v] of Object.entries(sockets)) outSockets[k] = tx(v);
  let attach: WeaponAttach;
  if (o.kind === 'weapon') {
    const muzzle = outSockets.muzzle && outSockets.muzzle[2] < -0.02 ? outSockets.muzzle : ([r4(after.front[0]), r4(after.front[1]), r4(after.front[2])] as V3);
    if (!outSockets.muzzle) notes.push('no muzzle socket; estimated from the front of the model');
    else if (muzzle !== outSockets.muzzle) notes.push('muzzle socket was behind the grip; estimated from the front of the model');
    attach = { grip: [0, 0, 0], muzzle };
    outSockets.grip = [0, 0, 0];
    outSockets.muzzle = muzzle;
  } else {
    attach = { grip: outSockets.hand_r ?? [r4(after.min[0] + 0.05), r4((after.max[1] - after.min[1]) * 0.5), 0], muzzle: outSockets.head ?? [0, r4(after.max[1] - 0.12), 0] };
  }
  stripMetadata(doc, o.name, o.kind);
  const node = doc.getRoot().listNodes().find(n => n.getMesh());
  if (node) node.setExtras(o.kind === 'weapon' ? { grip: attach.grip, muzzle: attach.muzzle } : { sockets: outSockets, height: r4(after.max[1] - after.min[1]) });
  if (o.compress !== false) await optimizeDoc(doc);
  const glb = new Uint8Array(await nio.writeBinary(doc));
  const size: V3 = [r4(after.max[0] - after.min[0]), r4(after.max[1] - after.min[1]), r4(after.max[2] - after.min[2])];
  return { glb, tris: after.tris, size, min: after.min.map(r4) as V3, max: after.max.map(r4) as V3, attach, sockets: outSockets, height: size[1], scale: r4(scale), notes };
}
