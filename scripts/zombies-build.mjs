#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, joinPrimitives, meshopt, prune, resample, simplifyPrimitive, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { findDatesInJson, glbJsonChunk, stripDocumentDates } from './maps/strip-dates.mjs';

const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'client', 'public', 'zombies');
const outFile = join(outDir, 'zombie.glb');
const GENERATOR = 'orchestra-hack zombies-build';

const SOURCE = {
  page: 'https://poly.pizza/m/VlXjG0N8Eg',
  url: 'https://static.poly.pizza/c4002f69-6979-42e8-ad6e-2f4e14fc3a9d.glb',
  sha256: '3afd2837b117f264afd037a350759b96d6f837fc9b381cca35cf6796b4bab09d',
};

const CLIPS = { Idle: 'idle', Walk: 'walk', Run_Arms: 'run', Punch: 'attack', HitReact: 'hit', Death: 'death' };
const FAR_RATIO = 0.12;
const EYE_RADIUS = 0.28;
const EYE_DEPTH = 0.22;

const { values: flags } = parseArgs({
  options: {
    src: { type: 'string' },
    out: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (flags.help) {
  console.log(
    [
      'usage: node scripts/zombies-build.mjs [--src <zombie.glb>] [--out <file.glb>]',
      `  source: --src, else a cached download of ${SOURCE.page} (Quaternius, CC0) checked against a pinned sha256`,
      '  keeps the idle, walk, run, attack, hit and death clips, merges the eyelids into the body, adds glowing eye',
      '  spheres under the head bone, adds a simplified far LOD mesh, grades the atlas darker and desaturated,',
      '  strips metadata and writes a meshopt-compressed GLB to client/public/zombies/zombie.glb',
    ].join('\n'),
  );
  process.exit(0);
}

const kb = n => `${(n / 1024).toFixed(1)} KiB`;
const sha = buf => createHash('sha256').update(buf).digest('hex');

async function sourceBytes() {
  if (flags.src) return readFileSync(resolve(flags.src));
  const cacheDir = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'orchestra-hack', 'zombies');
  const cached = join(cacheDir, 'quaternius-zombie.glb');
  if (!existsSync(cached)) {
    console.log(`downloading ${SOURCE.url}`);
    const r = await fetch(SOURCE.url);
    if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(`${cached}.tmp`, Buffer.from(await r.arrayBuffer()));
    renameSync(`${cached}.tmp`, cached);
  }
  const buf = readFileSync(cached);
  if (sha(buf) !== SOURCE.sha256) throw new Error(`source sha256 mismatch: ${sha(buf)} (expected ${SOURCE.sha256}); delete ${cached} to refetch`);
  return buf;
}

function loadSharp() {
  const fromFunctions = createRequire(createRequire(import.meta.url).resolve('@gltf-transform/functions'));
  const pixels = createRequire(fromFunctions.resolve('ndarray-pixels'));
  return pixels('sharp');
}

function icosphere(radius) {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(v => {
    const l = Math.hypot(...v);
    return v.map(c => c / l);
  });
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const mid = new Map();
  const midpoint = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    let i = mid.get(key);
    if (i === undefined) {
      const m = [0, 1, 2].map(k => (verts[a][k] + verts[b][k]) / 2);
      const l = Math.hypot(...m);
      verts.push(m.map(c => c / l));
      i = verts.length - 1;
      mid.set(key, i);
    }
    return i;
  };
  const next = [];
  for (const [a, b, c] of faces) {
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const ca = midpoint(c, a);
    next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
  }
  faces = next;
  verts = verts.map(v => v.map(c => c * radius));
  return { verts, faces };
}

function mulPoint(m, p) {
  return [0, 1, 2].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
}

function columnScale(m) {
  return (Math.hypot(m[0], m[1], m[2]) + Math.hypot(m[4], m[5], m[6]) + Math.hypot(m[8], m[9], m[10])) / 3;
}

async function atlasPixels(sharp, image) {
  const { data, info } = await sharp(Buffer.from(image)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return (u, v) => {
    const x = Math.min(info.width - 1, Math.max(0, Math.floor(u * info.width)));
    const y = Math.min(info.height - 1, Math.max(0, Math.floor(v * info.height)));
    const o = (y * info.width + x) * 3;
    return [data[o], data[o + 1], data[o + 2]];
  };
}

function eyeSockets(prim, headIndex, sample) {
  const P = prim.getAttribute('POSITION');
  const UV = prim.getAttribute('TEXCOORD_0');
  const J = prim.getAttribute('JOINTS_0');
  const W = prim.getAttribute('WEIGHTS_0');
  const p = [];
  const uv = [];
  const j = [];
  const w = [];
  const sides = { L: [], R: [] };
  for (let i = 0; i < P.getCount(); i++) {
    P.getElement(i, p);
    UV.getElement(i, uv);
    J.getElement(i, j);
    W.getElement(i, w);
    let best = 0;
    for (let k = 1; k < 4; k++) if (w[k] > w[best]) best = k;
    if (j[best] !== headIndex) continue;
    const c = sample(uv[0], uv[1]);
    if (c[0] + c[1] + c[2] > 80 || Math.max(...c) - Math.min(...c) > 6) continue;
    sides[p[0] >= 0 ? 'L' : 'R'].push([...p]);
  }
  const out = [];
  for (const side of ['L', 'R']) {
    const ps = sides[side];
    if (ps.length < 12) throw new Error(`eye socket ${side}: only ${ps.length} dark head vertices found`);
    const lo = [0, 1, 2].map(k => Math.min(...ps.map(q => q[k])));
    const hi = [0, 1, 2].map(k => Math.max(...ps.map(q => q[k])));
    const center = [(lo[0] + hi[0]) / 2, lo[1] + (hi[1] - lo[1]) * EYE_DEPTH, (lo[2] + hi[2]) / 2];
    const width = Math.min(hi[0] - lo[0], hi[2] - lo[2]);
    out.push({ side, center, width, depth: hi[1] - lo[1], count: ps.length });
  }
  return out;
}

const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.ERROR)).registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const sharp = loadSharp();

const src = await sourceBytes();
console.log(`source: ${flags.src ?? SOURCE.page} (${kb(src.length)}, sha256 ${sha(src).slice(0, 16)})`);
const doc = await io.readBinary(new Uint8Array(src));
const rootDoc = doc.getRoot();
const before = {
  bytes: src.length,
  anims: rootDoc.listAnimations().length,
  tris: rootDoc.listMeshes().reduce((s, m) => s + m.listPrimitives().reduce((t, p) => t + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0),
  tex: rootDoc.listTextures().reduce((s, t) => s + (t.getImage()?.byteLength ?? 0), 0),
};

const kept = new Set();
for (const a of rootDoc.listAnimations()) {
  const name = a.getName();
  const target = CLIPS[name];
  if (!target || kept.has(target)) {
    for (const c of a.listChannels()) c.dispose();
    for (const s of a.listSamplers()) s.dispose();
    a.dispose();
    continue;
  }
  a.setName(target);
  kept.add(target);
}
const missing = Object.values(CLIPS).filter(c => !kept.has(c));
if (missing.length) throw new Error(`missing clips: ${missing.join(', ')}`);

const nodes = rootDoc.listNodes();
const bodyNode = nodes.find(n => n.getName() === 'Zombie' && n.getMesh());
const lidNode = nodes.find(n => n.getName() === 'Eyelid' && n.getMesh());
if (!bodyNode) throw new Error('no Zombie mesh node');
const body = bodyNode.getMesh();
const skin = bodyNode.getSkin();
if (lidNode) {
  const lidSkin = lidNode.getSkin();
  const same = lidSkin && lidSkin.listJoints().every((j, i) => j === skin.listJoints()[i]);
  if (!same) throw new Error('eyelid skin does not match the body skin');
  for (const p of lidNode.getMesh().listPrimitives()) body.addPrimitive(p);
  const lidMesh = lidNode.getMesh();
  lidNode.dispose();
  lidMesh.dispose();
}
if (body.listPrimitives().length > 1) {
  const parts = body.listPrimitives();
  const joined = joinPrimitives(parts);
  for (const p of parts) {
    body.removePrimitive(p);
    p.dispose();
  }
  body.addPrimitive(joined);
}
await doc.transform(weld());
body.setName('ZombieBody');
bodyNode.setName('ZombieBody');
if (body.listPrimitives().length !== 1) throw new Error(`body has ${body.listPrimitives().length} primitives after join`);
const bodyPrim = body.listPrimitives()[0];
const atlasMat = bodyPrim.getMaterial();
atlasMat.setName('ZombieSkin');

const joints = skin.listJoints();
const headIndex = joints.findIndex(j => j.getName() === 'Head');
if (headIndex < 0) throw new Error('no Head joint');
const headNode = joints[headIndex];
const ibm = skin.getInverseBindMatrices().getElement(headIndex, []);
const atlasTex = atlasMat.getBaseColorTexture();
const sockets = eyeSockets(bodyPrim, headIndex, await atlasPixels(sharp, atlasTex.getImage()));
const sphere = icosphere(1);
const eyePos = [];
const eyeIdx = [];
for (const s of sockets) {
  const centerLocal = mulPoint(ibm, s.center);
  const r = s.width * EYE_RADIUS * columnScale(ibm);
  const base = eyePos.length / 3;
  for (const v of sphere.verts) eyePos.push(centerLocal[0] + v[0] * r, centerLocal[1] + v[1] * r, centerLocal[2] + v[2] * r);
  for (const f of sphere.faces) eyeIdx.push(base + f[0], base + f[1], base + f[2]);
}
const eyeNormals = [];
for (let i = 0; i < eyePos.length / 3; i++) {
  const v = sphere.verts[i % sphere.verts.length];
  eyeNormals.push(v[0], v[1], v[2]);
}
const buffer = rootDoc.listBuffers()[0];
const eyeMat = doc.createMaterial('ZombieEyes').setBaseColorFactor([0.25, 0.02, 0.01, 1]).setEmissiveFactor([1, 0.16, 0.05]).setRoughnessFactor(1).setMetallicFactor(0);
const eyePrim = doc
  .createPrimitive()
  .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(eyePos)).setBuffer(buffer))
  .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(eyeNormals)).setBuffer(buffer))
  .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(eyeIdx)).setBuffer(buffer))
  .setMaterial(eyeMat);
const eyeNode = doc.createNode('ZombieEyes').setMesh(doc.createMesh('ZombieEyes').addPrimitive(eyePrim));
headNode.addChild(eyeNode);

const farPrim = bodyPrim.clone();
const farMesh = doc.createMesh('ZombieFar').addPrimitive(farPrim);
const farNode = doc.createNode('ZombieFar').setMesh(farMesh).setSkin(skin).setTranslation(bodyNode.getTranslation()).setRotation(bodyNode.getRotation()).setScale(bodyNode.getScale());
for (const parent of bodyNode.listParents()) if (parent.propertyType === 'Node' || parent.propertyType === 'Scene') parent.addChild(farNode);
await simplifyPrimitive(farPrim, { simplifier: MeshoptSimplifier, ratio: FAR_RATIO, error: 0.05, lockBorder: false });

const graded = await sharp(Buffer.from(atlasTex.getImage()))
  .removeAlpha()
  .modulate({ saturation: 0.58, brightness: 0.74 })
  .recomb([
    [0.9, 0.06, 0.04],
    [0.05, 0.88, 0.07],
    [0.06, 0.08, 0.92],
  ])
  .png({ palette: true, colours: 64, compressionLevel: 9, effort: 10 })
  .toBuffer();
atlasTex.setImage(new Uint8Array(graded)).setMimeType('image/png').setName('zombie-atlas').setURI('zombie-atlas.png');

for (const t of rootDoc.listTextures()) if (t !== atlasTex) t.dispose();
for (const n of rootDoc.listNodes()) n.setExtras({});
for (const m of rootDoc.listMaterials()) m.setExtras({});
for (const m of rootDoc.listMeshes()) m.setExtras({});
rootDoc.setExtras({});
for (const s of rootDoc.listScenes()) s.setExtras({}).setName('zombie');

await doc.transform(
  resample({ ready: Promise.resolve(), tolerance: 1e-4 }),
  prune({ keepAttributes: false, keepLeaves: false, keepSolidTextures: false }),
  dedup(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 14, quantizeTexcoord: 12, quantizeNormal: 10 }),
);
stripDocumentDates(doc, { generator: GENERATOR });
rootDoc.getAsset().generator = GENERATOR;
const out = Buffer.from(await io.writeBinary(doc));
const json = glbJsonChunk(out);
const left = findDatesInJson(json ?? '{}');
if (left.length) throw new Error(`date-like strings remain: ${left.map(d => d.match).join(', ')}`);

const check = await io.readBinary(new Uint8Array(out));
const cr = check.getRoot();
const meshTris = name => {
  const m = cr.listMeshes().find(x => x.getName() === name);
  return m ? m.listPrimitives().reduce((t, p) => t + (p.getIndices()?.getCount() ?? 0) / 3, 0) : 0;
};
const clipInfo = cr.listAnimations().map(a => {
  let d = 0;
  for (const s of a.listSamplers()) d = Math.max(d, s.getInput().getMax([])[0]);
  return `${a.getName()} ${d.toFixed(2)}s`;
});
mkdirSync(outDir, { recursive: true });
const target = flags.out ? resolve(flags.out) : outFile;
writeFileSync(`${target}.tmp`, out);
renameSync(`${target}.tmp`, target);
console.log(`eyes: ${sockets.map(s => `${s.side} ${s.count} verts width ${s.width.toFixed(4)} depth ${s.depth.toFixed(4)}`).join(', ')}`);
console.log(`clips: ${before.anims} -> ${clipInfo.length} (${clipInfo.join(', ')})`);
console.log(`tris: ${before.tris} -> body ${meshTris('ZombieBody')}, far ${meshTris('ZombieFar')}, eyes ${meshTris('ZombieEyes')}`);
console.log(`texture: ${kb(before.tex)} -> ${kb(graded.length)} (graded, metadata stripped)`);
console.log(`glb: ${kb(before.bytes)} -> ${kb(out.length)}; wrote ${target}`);
