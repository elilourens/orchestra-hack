import { Document, NodeIO, Primitive, type Texture } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import type { V3 } from './math.ts';
import type { MaterialGroup, Role } from './mesh.ts';
import { hexToRgb, srgbToLinear } from './color.ts';

export const GLB_GENERATOR = 'orchestra-hack forge';

const ROLE_PBR: Record<Role, { metal: number; rough: number; emissive?: number; alpha?: number }> = {
  primary: { metal: 0.15, rough: 0.65 },
  secondary: { metal: 0.2, rough: 0.7 },
  accent: { metal: 0.3, rough: 0.5 },
  metal: { metal: 0.8, rough: 0.42 },
  brass: { metal: 0.85, rough: 0.35 },
  wood: { metal: 0, rough: 0.85 },
  leather: { metal: 0, rough: 0.8 },
  bone: { metal: 0, rough: 0.75 },
  fabric: { metal: 0, rough: 0.95 },
  glass: { metal: 0.1, rough: 0.12, alpha: 0.75 },
  emissive: { metal: 0, rough: 0.5, emissive: 1 },
  skin: { metal: 0, rough: 0.8 },
};

let io: NodeIO | null = null;

async function getIO(): Promise<NodeIO> {
  if (io) return io;
  await MeshoptDecoder.ready;
  io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  return io;
}

export interface GlbMeta {
  name: string;
  grip: V3;
  muzzle: V3;
}

export async function writeWeaponGlb(groups: readonly MaterialGroup[], meta: GlbMeta): Promise<Uint8Array> {
  return writeMeshGlb(groups, meta.name, { grip: meta.grip, muzzle: meta.muzzle }, 'weapon');
}

export async function writeMeshGlb(groups: readonly MaterialGroup[], name: string, extras: Record<string, unknown>, label: string): Promise<Uint8Array> {
  const doc = new Document();
  doc.getRoot().getAsset().generator = GLB_GENERATOR;
  const buffer = doc.createBuffer();
  const mesh = doc.createMesh(label);
  for (const g of groups) {
    if (g.geom.idx.length < 3) continue;
    const pbr = ROLE_PBR[g.mat.role];
    const rgb = hexToRgb(g.mat.color).map(srgbToLinear);
    const mat = doc
      .createMaterial(`${g.mat.role} ${g.mat.color}`)
      .setBaseColorFactor([rgb[0]!, rgb[1]!, rgb[2]!, pbr.alpha ?? 1])
      .setMetallicFactor(pbr.metal)
      .setRoughnessFactor(pbr.rough);
    if (pbr.emissive) mat.setEmissiveFactor([rgb[0]!, rgb[1]!, rgb[2]!]);
    if (pbr.alpha !== undefined) mat.setAlphaMode('BLEND');
    const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.geom.pos)).setBuffer(buffer);
    const vcount = g.geom.pos.length / 3;
    const idxArr = vcount < 65535 ? new Uint16Array(g.geom.idx) : new Uint32Array(g.geom.idx);
    const idx = doc.createAccessor().setType('SCALAR').setArray(idxArr).setBuffer(buffer);
    mesh.addPrimitive(doc.createPrimitive().setAttribute('POSITION', pos).setIndices(idx).setMaterial(mat));
  }
  const node = doc.createNode(sanitizeNodeName(name)).setMesh(mesh);
  node.setExtras(extras);
  const scene = doc.createScene(label).addChild(node);
  doc.getRoot().setDefaultScene(scene);
  const out = await (await getIO()).writeBinary(doc);
  return new Uint8Array(out);
}

function sanitizeNodeName(n: string): string {
  return n.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 40) || 'weapon';
}

export interface ReadPrimitive {
  pos: number[];
  idx: number[];
  materialName: string;
  baseColor: [number, number, number, number];
  colors: number[] | null;
  uvs: number[] | null;
  texture: { mime: string; data: Uint8Array } | null;
}

function textureOf(t: Texture | null): { mime: string; data: Uint8Array } | null {
  if (!t) return null;
  const data = t.getImage();
  if (!data) return null;
  return { mime: t.getMimeType() || 'image/png', data: new Uint8Array(data) };
}

export async function readGlbPrimitives(bytes: Uint8Array): Promise<ReadPrimitive[]> {
  const doc = await (await getIO()).readBinary(bytes);
  const out: ReadPrimitive[] = [];
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  if (!scene) return out;
  scene.traverse(node => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const m = node.getWorldMatrix();
    const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== Primitive.Mode.TRIANGLES) continue;
      const posAcc = prim.getAttribute('POSITION');
      if (!posAcc) continue;
      const n = posAcc.getCount();
      const pos: number[] = new Array<number>(n * 3);
      const el: number[] = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        posAcc.getElement(i, el);
        const x = el[0]!;
        const y = el[1]!;
        const z = el[2]!;
        pos[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
        pos[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        pos[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      }
      const ia = prim.getIndices();
      const idx: number[] = [];
      if (ia) {
        const arr = ia.getArray();
        if (arr) for (let i = 0; i < arr.length; i++) idx.push(Number(arr[i]));
      } else {
        for (let i = 0; i < n; i++) idx.push(i);
      }
      if (det < 0) {
        for (let i = 0; i + 2 < idx.length; i += 3) {
          const t = idx[i + 1]!;
          idx[i + 1] = idx[i + 2]!;
          idx[i + 2] = t;
        }
      }
      const colAcc = prim.getAttribute('COLOR_0');
      let colors: number[] | null = null;
      if (colAcc) {
        colors = new Array<number>(n * 3);
        const c: number[] = [1, 1, 1, 1];
        const normalized = colAcc.getNormalized() || colAcc.getComponentType() !== 5126;
        const maxv = colAcc.getComponentType() === 5121 ? 255 : colAcc.getComponentType() === 5123 ? 65535 : 1;
        for (let i = 0; i < n; i++) {
          colAcc.getElement(i, c);
          for (let k = 0; k < 3; k++) colors[i * 3 + k] = normalized && maxv > 1 && c[k]! > 1 ? c[k]! / maxv : c[k]!;
        }
      }
      const mat = prim.getMaterial();
      const uvAcc = prim.getAttribute('TEXCOORD_0');
      let uvs: number[] | null = null;
      if (uvAcc && mat?.getBaseColorTexture()) {
        uvs = new Array<number>(n * 2);
        const u: number[] = [0, 0];
        for (let i = 0; i < n; i++) {
          uvAcc.getElement(i, u);
          uvs[i * 2] = u[0]!;
          uvs[i * 2 + 1] = u[1]!;
        }
      }
      const bc = mat?.getBaseColorFactor() ?? [1, 1, 1, 1];
      out.push({
        pos,
        idx,
        materialName: mat?.getName() ?? '',
        baseColor: [bc[0] ?? 1, bc[1] ?? 1, bc[2] ?? 1, bc[3] ?? 1],
        colors,
        uvs,
        texture: uvs ? textureOf(mat?.getBaseColorTexture() ?? null) : null,
      });
    }
  });
  return out;
}

export function isGlb(bytes: Uint8Array): boolean {
  return bytes.length > 20 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46;
}

export function glbJsonChunk(bytes: Uint8Array): string | null {
  if (!isGlb(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) return null;
  return Buffer.from(bytes.subarray(20, 20 + len)).toString('utf8');
}
