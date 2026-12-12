#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { validateMapManifest } from '../shared/src/map.ts';
import { buildCollisionSoup } from './maps/collision.mjs';
import { generateOccluders } from './maps/occluders.mjs';
import { compareFingerprints, createIO, documentStats, GENERATOR, isCompressed, nodeFingerprint, optimizeDocument } from './maps/optimize.mjs';
import { buildBVH } from './maps/physics.mjs';
import { findDates, glbJsonChunk, stripDocumentDates } from './maps/strip-dates.mjs';
import { loadWithThree } from './maps/three-load.mjs';
import { validateLayout, wallSanity } from './maps/validate.mjs';

const root = resolve(import.meta.dirname, '..');
const mapsDir = join(root, 'maps');

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    src: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (flags.help) {
  console.log(
    [
      'usage: node scripts/maps-build.mjs [id...] [--src <file.glb>] [--dry-run] [--force]',
      '  source per map: --src (single id only) > maps/<id>/source.glb > maps/<id>/map.glb (in place)',
      '  optimises the GLB (dedup, prune, weld, meshopt), strips date-like metadata,',
      '  regenerates occluders in map.json and validates spawns, teleports and line of sight.',
      '  a GLB already written by maps-build is kept byte-identical unless --force is given.',
    ].join('\n'),
  );
  process.exit(0);
}

const kb = n => `${(n / 1024).toFixed(0)} KiB`;
const mb = n => `${(n / 1024 / 1024).toFixed(2)} MB`;

function listMapIds() {
  if (!existsSync(mapsDir)) return [];
  return readdirSync(mapsDir)
    .filter(d => existsSync(join(mapsDir, d, 'map.json')))
    .sort();
}

function formatManifest(m) {
  return (
    JSON.stringify(m, null, 2)
      .replace(/\[\s+(-?[\d.e+-]+(?:,\s+-?[\d.e+-]+)*)\s+\]/g, (_, inner) => `[${inner.split(/,\s+/).join(', ')}]`)
      .replace(/\{\s+"min": (\[[^\]]*\]),\s+"max": (\[[^\]]*\])\s+\}/g, '{ "min": $1, "max": $2 }') + '\n'
  );
}

function soupBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max };
}

async function buildMap(io, id, srcFlag) {
  const dir = join(mapsDir, id);
  const manifestPath = join(dir, 'map.json');
  if (!existsSync(manifestPath)) throw new Error(`${id}: missing ${manifestPath}`);
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const pre = validateMapManifest(raw);
  if (!pre.ok) throw new Error(`${id}: map.json is invalid before build:\n  ${pre.errors.join('\n  ')}`);
  const manifest = pre.manifest;
  const glbPath = join(dir, manifest.glb);
  const sourceGlb = join(dir, 'source.glb');
  const src = srcFlag ? resolve(srcFlag) : existsSync(sourceGlb) ? sourceGlb : glbPath;
  if (!existsSync(src)) throw new Error(`${id}: no source GLB (looked for --src, ${sourceGlb}, ${glbPath})`);
  const inPlace = resolve(src) === resolve(glbPath);
  console.log(`\n== ${id} ==\nsource: ${src}${inPlace ? ' (in place)' : ''}`);

  const srcBuf = readFileSync(src);
  const srcBytes = srcBuf.length;
  const srcJson = glbJsonChunk(srcBuf);
  const srcGenerator = srcJson ? JSON.parse(srcJson).asset?.generator : undefined;
  const alreadyBuilt = srcGenerator === GENERATOR && findDates(srcJson).length === 0;
  const doc = await io.readBinary(new Uint8Array(srcBuf));
  const before = documentStats(doc);
  const fpBefore = nodeFingerprint(doc);
  const wasCompressed = isCompressed(doc);
  let out;
  let stripped = [];
  if (alreadyBuilt && !flags.force) {
    out = srcBuf;
    console.log('glb was already produced by maps-build: geometry left byte-identical (use --force to re-optimise)');
  } else {
    await optimizeDocument(doc);
    stripped = stripDocumentDates(doc, { generator: GENERATOR });
    out = Buffer.from(await io.writeBinary(doc));
  }

  const json = glbJsonChunk(out);
  const left = findDates(json ?? '');
  if (left.length > 0) throw new Error(`${id}: date-like strings remain in the GLB JSON chunk: ${left.map(d => `${d.name} "${d.match}"`).join(', ')}`);

  const outDoc = await io.readBinary(new Uint8Array(out));
  const after = documentStats(outDoc);
  const problems = compareFingerprints(fpBefore, nodeFingerprint(outDoc));
  if (problems.length > 0) throw new Error(`${id}: optimisation changed the scene:\n  ${problems.slice(0, 20).join('\n  ')}`);
  const lostImages = [...before.imageHashes].filter(h => !after.imageHashes.has(h));
  if (lostImages.length > 0 || after.imageHashes.size !== before.imageHashes.size) throw new Error(`${id}: ${lostImages.length} texture image(s) changed; textures must pass through untouched`);

  const three = await loadWithThree(out);
  const holderPrefixes = [manifest.lighting.lightmap?.holderPrefix ?? 'LMHOLD_', 'FLHOLD_'];
  const holders = three.holders.filter(n => holderPrefixes.some(p => n.startsWith(p)));
  if (manifest.lighting.lightmap && holders.length === 0) throw new Error(`${id}: no ${manifest.lighting.lightmap.holderPrefix} holder meshes survived`);

  const soup = buildCollisionSoup(three.gltf.scene, manifest.collision);
  const bvh = buildBVH(soup.positions);
  const sb = soupBounds(soup.positions);
  const vmin = sb.min.map((v, i) => Math.max(v, manifest.bounds.min[i]));
  const vmax = sb.max.map((v, i) => Math.min(v, manifest.bounds.max[i]));
  const occ = generateOccluders(soup.positions, { min: vmin, max: vmax });

  const layout = validateLayout(manifest, bvh, occ.boxes);
  const origins = manifest.spawns.map(s => s.pos);
  const sanity = wallSanity(bvh, occ.boxes, origins);
  if (sanity.occBlocked === 0) layout.errors.push('occluders block none of the sanity rays (expected walls to block)');
  if (sanity.recall < 0.6) layout.errors.push(`occluders only block ${(sanity.recall * 100).toFixed(0)}% of the rays the collision mesh blocks`);

  const nextRaw = { ...raw, occluders: occ.boxes };
  const post = validateMapManifest(nextRaw);
  if (!post.ok) layout.errors.push(...post.errors.map(e => `manifest: ${e}`));

  console.log(`glb: ${mb(srcBytes)} -> ${mb(out.length)} (${((100 * out.length) / srcBytes).toFixed(0)}%)${wasCompressed ? ', source was already meshopt-compressed' : ''}`);
  console.log(`tris: ${before.tris} -> ${after.tris}; nodes ${before.nodes} -> ${after.nodes}; meshes ${before.meshes} -> ${after.meshes}; materials ${before.materials} -> ${after.materials}; accessors ${before.accessors} -> ${after.accessors}`);
  console.log(`textures: ${before.textures} -> ${after.textures}, ${kb(before.textureBytes)} -> ${kb(after.textureBytes)} (passed through; largest ${after.maxTexture}px${after.oversizeTextures.length ? `; >2048: ${after.oversizeTextures.join(', ')} (lightmap, kept)` : ''}); KTX2 skipped (needs toktx)`);
  console.log(`three.js GLTFLoader: ${three.meshes.length} meshes, ${three.tris} tris, ${three.uv1} with uv1, holders: ${holders.join(' ')}`);
  console.log(`userData keys: ${Object.entries(three.userDataKeys).map(([k, v]) => `${k}=${v}`).join(' ')}${three.sceneExtrasKeys.length ? `; scene extras: ${three.sceneExtrasKeys.join(' ')}` : ''}`);
  const strippedNote = stripped.length ? stripped.map(c => `${c.where}: ${c.before.slice(0, 120)} -> ${c.after.slice(0, 120)}`).join('; ') : 'nothing date-like found';
  console.log(`metadata: ${out === srcBuf ? 'already clean' : `${strippedNote} (generator set to "${GENERATOR}")`}`);
  console.log(`collision: ${soup.meshes.length} meshes, ${soup.positions.length / 9} tris; bounds ${sb.min.map(v => v.toFixed(1)).join(',')} .. ${sb.max.map(v => v.toFixed(1)).join(',')}`);
  console.log(`occluders: ${occ.boxes.length} (${occ.stats.walls} walls, ${occ.stats.slabs} slabs, ${occ.stats.dropped} dropped by cap; voxel ${occ.stats.voxel} m, grid ${occ.stats.dims.join('x')})`);
  console.log(`sanity: of ${sanity.total} eye-height rays from spawns, mesh blocks ${sanity.meshBlocked}, occluders block ${sanity.occBlocked} (recall ${(sanity.recall * 100).toFixed(0)}%)`);
  for (const n of layout.notes) console.log(`check: ${n}`);

  if (layout.errors.length > 0) throw new Error(`${id}: validation failed:\n  ${layout.errors.join('\n  ')}`);

  if (flags['dry-run']) {
    console.log('dry run: nothing written');
    return;
  }
  const glbUnchanged = inPlace && out === srcBuf;
  if (!glbUnchanged) {
    const tmp = `${glbPath}.tmp`;
    writeFileSync(tmp, out);
    renameSync(tmp, glbPath);
  }
  const text = formatManifest(nextRaw);
  const manifestUnchanged = readFileSync(manifestPath, 'utf8') === text;
  if (!manifestUnchanged) writeFileSync(manifestPath, text);
  console.log(`${glbUnchanged ? 'kept' : 'wrote'} ${glbPath}; ${manifestUnchanged ? 'kept' : 'wrote'} ${manifestPath}`);
}

const ids = positionals.length > 0 ? positionals : listMapIds();
if (ids.length === 0) {
  console.error('maps-build: no maps found (expected maps/<id>/map.json)');
  process.exit(1);
}
if (flags.src && ids.length !== 1) {
  console.error('maps-build: --src needs exactly one map id');
  process.exit(1);
}
const io = await createIO();
let failed = 0;
for (const id of ids) {
  try {
    await buildMap(io, id, flags.src);
  } catch (e) {
    failed++;
    console.error(`maps-build: ${e.message}`);
  }
}
if (failed > 0) {
  console.error(`maps-build: ${failed} map(s) failed`);
  process.exit(1);
}
console.log(`\nmaps-build: ok (${ids.join(', ')})`);
