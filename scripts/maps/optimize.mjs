import { createHash } from 'node:crypto';
import { Logger, NodeIO, ImageUtils, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

export const GENERATOR = 'orchestra-hack maps-build';
export const KEEP_EXTRAS = ['lm', 'lm_atlas', 'collider', 'nocol', 'vl', 'flk', 'ext', 'ceil', 'grp', 'zone', 'nocast', 'horror'];

export async function createIO() {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  return new NodeIO().setLogger(new Logger(Logger.Verbosity.ERROR)).registerExtensions(ALL_EXTENSIONS).registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  });
}

function primTris(prim) {
  const idx = prim.getIndices();
  const pos = prim.getAttribute('POSITION');
  const n = idx ? idx.getCount() : pos ? pos.getCount() : 0;
  return prim.getMode() === 4 ? n / 3 : 0;
}

export function documentStats(doc) {
  const root = doc.getRoot();
  let tris = 0;
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) tris += primTris(prim);
  }
  let textureBytes = 0;
  let maxTexture = 0;
  const big = [];
  const imageHashes = new Set();
  for (const t of root.listTextures()) {
    const img = t.getImage();
    if (!img) continue;
    textureBytes += img.byteLength;
    imageHashes.add(createHash('sha256').update(img).digest('hex'));
    const size = ImageUtils.getSize(img, t.getMimeType());
    if (size) {
      const m = Math.max(size[0], size[1]);
      maxTexture = Math.max(maxTexture, m);
      if (m > 2048) big.push(`${t.getName() || '(unnamed)'} ${size[0]}x${size[1]}`);
    }
  }
  return {
    nodes: root.listNodes().length,
    meshes: root.listMeshes().length,
    materials: root.listMaterials().length,
    accessors: root.listAccessors().length,
    textures: root.listTextures().length,
    textureBytes,
    maxTexture,
    oversizeTextures: big,
    imageHashes,
    tris,
  };
}

export function nodeFingerprint(doc) {
  const out = new Map();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    const prims = mesh ? mesh.listPrimitives() : [];
    const semantics = new Set();
    let tris = 0;
    for (const p of prims) {
      for (const s of p.listSemantics()) semantics.add(s);
      tris += primTris(p);
    }
    const extras = node.getExtras() ?? {};
    const kept = {};
    for (const k of Object.keys(extras).sort()) if (KEEP_EXTRAS.includes(k)) kept[k] = extras[k];
    out.set(node.getName(), { mesh: !!mesh, semantics: [...semantics].sort().join(','), tris, extras: JSON.stringify(kept) });
  }
  return out;
}

export function compareFingerprints(before, after) {
  const problems = [];
  for (const [name, b] of before) {
    const a = after.get(name);
    if (!a) {
      problems.push(`node "${name}" missing after optimisation`);
      continue;
    }
    if (b.mesh !== a.mesh) problems.push(`node "${name}" lost its mesh`);
    if (b.tris !== a.tris) problems.push(`node "${name}" triangle count ${b.tris} -> ${a.tris}`);
    const need = b.semantics.split(',').filter(s => /^(TEXCOORD_1|COLOR_0|COLOR_1|POSITION|TEXCOORD_0)$/.test(s));
    const have = new Set(a.semantics.split(','));
    for (const s of need) if (!have.has(s)) problems.push(`node "${name}" lost ${s}`);
    if (b.extras !== a.extras) problems.push(`node "${name}" extras changed ${b.extras} -> ${a.extras}`);
  }
  for (const name of after.keys()) if (!before.has(name)) problems.push(`unexpected node "${name}" after optimisation`);
  return problems;
}

export function isCompressed(doc) {
  return doc
    .getRoot()
    .listExtensionsUsed()
    .some(e => e.extensionName === 'EXT_meshopt_compression');
}

export async function optimizeDocument(doc) {
  await doc.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE, PropertyType.MATERIAL] }),
    prune({ keepAttributes: true, keepIndices: true, keepLeaves: true, keepSolidTextures: true, keepExtras: true }),
    weld(),
    meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 14, quantizeTexcoord: 14, quantizeColor: 12 }),
    dedup({ propertyTypes: [PropertyType.ACCESSOR] }),
    prune({ keepAttributes: true, keepIndices: true, keepLeaves: true, keepSolidTextures: true, keepExtras: true }),
  );
}

export const EDITOR_EXTRAS = ['blenderkit', 'asset_data'];

export function stripEditorExtras(doc) {
  let removed = 0;
  const root = doc.getRoot();
  const props = [...root.listMaterials(), ...root.listMeshes(), ...root.listNodes(), ...root.listTextures(), ...root.listScenes()];
  for (const p of props) {
    const ex = p.getExtras();
    if (!ex || !EDITOR_EXTRAS.some(k => k in ex)) continue;
    const next = { ...ex };
    for (const k of EDITOR_EXTRAS) delete next[k];
    p.setExtras(next);
    removed++;
  }
  return removed;
}
