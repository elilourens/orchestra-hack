#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { validateMapManifest } from '../shared/src/map.ts';
import { buildCollisionSoup } from './maps/collision.mjs';
import { deriveFromHtml, isStreetSpot } from './maps/html-derive.mjs';
import { mergeManifest } from './maps/merge.mjs';
import { generateOccluders } from './maps/occluders.mjs';
import { compareFingerprints, createIO, documentStats, GENERATOR, isCompressed, nodeFingerprint, optimizeDocument, EDITOR_EXTRAS, stripEditorExtras } from './maps/optimize.mjs';
import { buildMapNav, navText } from './maps/nav.mjs';
import { buildBVH } from './maps/physics.mjs';
import { cleanCredits, downscaleColourTextures, formatManifest, imageHash, occluderVolume, protectedTextures, soupBounds } from './maps/pipeline.mjs';
import { repairLayout } from './maps/repair.mjs';
import { findDates, findDatesInJson, glbJsonChunk, stripDocumentDates } from './maps/strip-dates.mjs';
import { loadWithThree } from './maps/three-load.mjs';
import { lineOfSight, validateLayout, wallSanity } from './maps/validate.mjs';
import { boundsFromWalkable, walkableRegion } from './maps/walkable.mjs';

const root = resolve(import.meta.dirname, '..');
const mapsDir = join(root, 'maps');
const ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const SKIP_FILES = new Set(['.relay_stamp', 'PUBLISHED.json', 'NOTES.md']);

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'max-mb': { type: 'string', default: '35' },
    'dry-run': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (flags.help || positionals.length !== 2) {
  console.log(
    [
      'usage: pnpm maps:import <inbox dir> <map id> [--max-mb 35] [--dry-run]',
      '  e.g. pnpm maps:import ~/inbox/maps/corgi-horror corgi-horror',
      '  copies the publish to a temp dir, optimises the single .glb (meshopt, date stripping),',
      '  merges index.html tunables, rooms and collision rules into maps/<id>/map.json,',
      '  regenerates occluders, repairs and validates spawns, teleports and the spawn 0/1 duel line,',
      '  and writes maps/<id>/{map.glb,map.json,CREDITS.md,import.json}.',
    ].join('\n'),
  );
  process.exit(flags.help ? 0 : 1);
}

const [inboxArg, id] = positionals;
const maxBytes = Math.round(Number(flags['max-mb']) * 1024 * 1024);
const mb = n => `${(n / 1024 / 1024).toFixed(2)} MB`;
const fmt = p => `[${p.map(v => Math.round(v * 100) / 100).join(', ')}]`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function fail(msg) {
  console.error(`maps-import: ${msg}`);
  process.exit(1);
}

function readStamp(dir) {
  const f = join(dir, '.relay_stamp');
  return existsSync(f) ? readFileSync(f) : null;
}

async function snapshotInbox(dir) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const before = readStamp(dir);
    const tmp = mkdtempSync(join(tmpdir(), 'maps-import-'));
    try {
      cpSync(dir, tmp, { recursive: true, dereference: true });
      const after = readStamp(dir);
      const copied = readStamp(tmp);
      const same = (a, b) => (a === null && b === null) || (a !== null && b !== null && a.equals(b));
      if (same(before, after) && same(before, copied)) return tmp;
      console.log(`inbox changed while copying (attempt ${attempt}), retrying`);
    } catch (e) {
      console.log(`copy failed (attempt ${attempt}): ${e.message}; retrying`);
    }
    rmSync(tmp, { recursive: true, force: true });
    await sleep(500 * attempt);
  }
  throw new Error(`could not take a stable copy of ${dir}`);
}

function writeIfChanged(path, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (existsSync(path) && readFileSync(path).equals(buf)) return false;
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, buf);
  renameSync(tmp, path);
  return true;
}

function ensureIndex(mapId) {
  const file = join(mapsDir, 'index.json');
  const cur = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { default: mapId, order: [] };
  const order = Array.isArray(cur.order) ? [...cur.order] : [];
  if (!order.includes(mapId)) order.push(mapId);
  const next = { default: typeof cur.default === 'string' ? cur.default : mapId, order };
  return writeIfChanged(file, JSON.stringify(next, null, 2) + '\n');
}

async function runImport(io, srcDir) {
  const files = readdirSync(srcDir).filter(f => statSync(join(srcDir, f)).isFile());
  const glbs = files.filter(f => f.toLowerCase().endsWith('.glb'));
  if (glbs.length !== 1) throw new Error(`expected exactly one .glb in the publish, found ${glbs.length ? glbs.join(', ') : 'none'}`);
  const glbName = glbs[0];
  const htmlPath = join(srcDir, 'index.html');
  const html = existsSync(htmlPath) ? readFileSync(htmlPath, 'utf8') : '';
  if (!html) console.log('warning: no index.html in the publish; tunables and rooms cannot be derived');

  const dir = join(mapsDir, id);
  const manifestPath = join(dir, 'map.json');
  const importPath = join(dir, 'import.json');
  let existing = null;
  if (existsSync(manifestPath)) {
    const pre = validateMapManifest(JSON.parse(readFileSync(manifestPath, 'utf8')));
    if (!pre.ok) throw new Error(`existing map.json is invalid:\n  ${pre.errors.join('\n  ')}`);
    existing = JSON.parse(readFileSync(manifestPath, 'utf8'));
  }
  const baseline = existsSync(importPath) ? (JSON.parse(readFileSync(importPath, 'utf8')).derived ?? null) : null;
  const glbOut = join(dir, existing?.glb ?? 'map.glb');
  const prevGlbBytes = existsSync(glbOut) ? statSync(glbOut).size : null;

  const srcBuf = readFileSync(join(srcDir, glbName));
  const doc = await io.readBinary(new Uint8Array(srcBuf));
  const before = documentStats(doc);
  const fpBefore = nodeFingerprint(doc);
  const wasCompressed = isCompressed(doc);
  const root = doc.getRoot();
  const nodeNames = root.listNodes().map(n => n.getName());
  const sceneExtras = root.listScenes()[0]?.getExtras() ?? {};
  const keep = protectedTextures(doc);
  const keepHashes = new Set([...keep].map(t => imageHash(t.getImage())));

  await optimizeDocument(doc);
  const editorExtras = stripEditorExtras(doc);
  const stripped = stripDocumentDates(doc, { generator: GENERATOR });
  let out = Buffer.from(await io.writeBinary(doc));
  const downscaled = [];
  for (let round = 0; out.length > maxBytes && round < 4; round++) {
    const step = await downscaleColourTextures(doc, out.length - maxBytes, keep);
    if (step.length === 0) break;
    downscaled.push(...step);
    out = Buffer.from(await io.writeBinary(doc));
  }
  if (out.length > maxBytes) {
    throw new Error(
      `optimised GLB is ${mb(out.length)}, over the ${mb(maxBytes)} budget even after meshopt${downscaled.length ? ` and downscaling ${downscaled.length} colour texture(s)` : ''}; lightmaps are never recompressed. Reduce the publish (fewer or smaller non-lightmap textures) or raise --max-mb.`,
    );
  }

  const json = glbJsonChunk(out);
  const left = findDatesInJson(json ?? '{}');
  if (left.length > 0) throw new Error(`date-like strings remain in the GLB JSON chunk: ${left.map(d => `${d.name} "${d.match}"`).join(', ')}`);
  const outDoc = await io.readBinary(new Uint8Array(out));
  const after = documentStats(outDoc);
  const problems = compareFingerprints(fpBefore, nodeFingerprint(outDoc));
  if (problems.length > 0) throw new Error(`optimisation changed the scene:\n  ${problems.slice(0, 20).join('\n  ')}`);
  const lostLm = [...keepHashes].filter(h => !after.imageHashes.has(h));
  if (lostLm.length > 0) throw new Error(`${lostLm.length} lightmap/holder texture(s) changed; they must pass through untouched`);
  const changedImages = [...before.imageHashes].filter(h => !after.imageHashes.has(h)).length;
  const downscaledCount = new Set(downscaled.map(d => d.texture)).size;
  if (changedImages > downscaledCount) throw new Error(`${changedImages} texture image(s) changed but only ${downscaledCount} were downscaled on purpose`);

  const derived = html
    ? deriveFromHtml(html, { sceneExtras, nodeNames })
    : { name: null, look: {}, rooms: [], meta: {}, collision: {}, hidePrefixes: [], fields: {} };
  const three = await loadWithThree(out);

  const first = mergeManifest(existing, derived, baseline, { id });
  const soup = buildCollisionSoup(three.gltf.scene, first.manifest.collision);
  if (soup.positions.length === 0) throw new Error('collision soup is empty (check collision exclusions)');
  const bvh = buildBVH(soup.positions, soup.solids);
  const seeds = [...first.manifest.spawns.map(s => s.pos), ...derived.rooms.map(r => r.pos), ...first.manifest.teleports.flatMap(t => [t.to.pos, t.from.min])];
  const region = walkableRegion(bvh, seeds, soupBounds(soup.positions));
  if (region.cells === 0) throw new Error('no walkable floor found around the spawns and room spots');
  derived.bounds = boundsFromWalkable(region);
  const merged = mergeManifest(existing, derived, baseline, { id });
  const occ = generateOccluders(soup.positions, occluderVolume(soup.positions, merged.manifest.bounds));
  merged.manifest.occluders = occ.boxes;

  const repaired = repairLayout(merged.manifest, bvh, occ.boxes, { addedSpawns: merged.addedSpawns, wantTeleports: merged.wantTeleports, rooms: derived.rooms });
  if (repaired.errors.length) throw new Error(`cannot repair the layout:\n  ${repaired.errors.join('\n  ')}`);
  const manifest = repaired.manifest;
  const navOut = buildMapNav(bvh, manifest, { id });
  manifest.zombieSpawns = navOut.zombieSpawns;

  const holderPrefixes = [manifest.lighting.lightmap?.holderPrefix ?? 'LMHOLD_', 'FLHOLD_'];
  const holders = three.holders.filter(n => holderPrefixes.some(p => n.startsWith(p)));
  const layout = validateLayout(manifest, bvh, occ.boxes);
  if (manifest.lighting.lightmap && holders.length === 0) layout.errors.push(`no ${manifest.lighting.lightmap.holderPrefix} holder meshes survived`);
  const sanity = wallSanity(bvh, occ.boxes, manifest.spawns.map(s => s.pos));
  if (sanity.occBlocked === 0) layout.errors.push('occluders block none of the sanity rays (expected walls to block)');
  if (sanity.recall < 0.6) layout.errors.push(`occluders only block ${(sanity.recall * 100).toFixed(0)}% of the rays the collision mesh blocks`);
  const post = validateMapManifest(manifest);
  if (!post.ok) layout.errors.push(...post.errors.map(e => `manifest: ${e}`));
  if (navOut.stats.nodes === 0) layout.errors.push('nav grid is empty');
  if (layout.errors.length > 0) throw new Error(`validation failed:\n  ${layout.errors.join('\n  ')}`);

  const creditsSrc = join(srcDir, 'CREDITS.md');
  const credits = existsSync(creditsSrc) ? cleanCredits(readFileSync(creditsSrc, 'utf8'), glbName, manifest.glb) : null;
  const importDoc = { source: { glb: glbName }, derived };
  const manifestText = formatManifest(manifest);
  const importText = JSON.stringify(importDoc, null, 2) + '\n';
  for (const [label, text] of [
    ['map.json', manifestText],
    ['import.json', importText],
    ['CREDITS.md', credits ?? ''],
  ]) {
    const d = findDates(text);
    if (d.length) throw new Error(`${label} would contain date-like text: ${d.map(x => x.match).join(', ')}`);
    if (text.includes(String.fromCharCode(60, 33, 45, 45))) throw new Error(`${label} would contain an HTML comment`);
  }

  const sb = soupBounds(soup.positions);
  const [s0, s1] = manifest.spawns;
  const dist = Math.hypot(s0.pos[0] - s1.pos[0], s0.pos[2] - s1.pos[2]);
  const los = lineOfSight(bvh, occ.boxes, s0.pos, s1.pos);
  const losClear = los.every(l => !l.mesh && !l.occluder);
  const cards = three.meshes.filter(m => /(^|__)(LK_)?sky_|SkyDome/i.test(m.name)).map(m => m.name);
  const lines = [
    `\n== ${id} <- ${basename(resolve(inboxArg))}/${glbName} ==`,
    `glb: ${mb(srcBuf.length)} -> ${mb(out.length)} (${((100 * out.length) / srcBuf.length).toFixed(0)}%)${wasCompressed ? ', source was already meshopt-compressed' : ''}${prevGlbBytes !== null ? `; previous map.glb ${mb(prevGlbBytes)}` : ''}`,
    `tris: ${before.tris} -> ${after.tris}; nodes ${after.nodes}; meshes ${before.meshes} -> ${after.meshes}; materials ${before.materials} -> ${after.materials}`,
    `textures: ${after.textures} (${mb(after.textureBytes)}; largest ${after.maxTexture}px; ${keep.size} lightmap/holder textures untouched${downscaled.length ? `; downscaled ${downscaled.map(d => `${d.name} ${d.from.join('x')}->${d.to.join('x')}`).join(', ')}` : '; none downscaled'})`,
    `metadata: ${stripped.length ? `stripped date-like values from ${stripped.length} propert${stripped.length === 1 ? 'y' : 'ies'} (${[...new Set(stripped.map(c => c.where))].slice(0, 4).join(', ')})` : 'nothing date-like found'}; editor extras (${EDITOR_EXTRAS.join(', ')}) removed from ${editorExtras} propert${editorExtras === 1 ? 'y' : 'ies'}; generator "${GENERATOR}"`,
    `three.js: ${three.meshes.length} meshes, ${three.uv1} with uv1; holders ${holders.length} (${holders.slice(0, 6).join(' ')}${holders.length > 6 ? ' ...' : ''})`,
    `extras: node userData ${Object.entries(three.userDataKeys).map(([k, v]) => `${k}=${v}`).join(' ') || 'none'}; scene extras ${three.sceneExtrasKeys.join(' ') || 'none'}${derived.meta?.flicker ? ` (flicker lights ${derived.meta.flicker})` : ''}`,
    `sky/skyline meshes: ${cards.join(' ') || 'none'}`,
    `collision: ${soup.meshes.length} meshes, ${soup.positions.length / 9} tris, soup ${fmt(sb.min)}..${fmt(sb.max)}; exclude prefixes [${manifest.collision.excludePrefixes.join(', ')}], pattern ${manifest.collision.excludePattern ?? '(none)'}${manifest.collision.colliderFlag ? `, collider flag ${manifest.collision.colliderFlag}` : ''}; hide [${manifest.hidePrefixes.join(', ')}]`,
    `walkable: ${region.cells} cells of 0.5 m reachable from spawns/spots, ${fmt(region.min)}..${fmt(region.max)}${region.truncated ? ' (truncated)' : ''}`,
    `bounds: ${fmt(manifest.bounds.min)}..${fmt(manifest.bounds.max)}; killZ ${manifest.killZ}`,
    `spawns: ${manifest.spawns.length} (${manifest.spawns.filter(s => s.pos[2] > 15.2 || Math.abs(s.pos[0]) > 15.2).length} outside the building); teleports: ${manifest.teleports.length} (${manifest.teleports.map(t => t.id).join(', ')})`,
    `duel: spawn0 ${fmt(s0.pos)} yaw ${s0.yaw} / spawn1 ${fmt(s1.pos)} yaw ${s1.yaw}; ${dist.toFixed(2)} m; LOS ${losClear ? 'clear' : 'BLOCKED'} (${los.length} eye->chest/head rays vs BVH and ${occ.boxes.length} occluders)`,
    `occluders: ${occ.boxes.length} (${occ.stats.walls} walls, ${occ.stats.slabs} slabs, ${occ.stats.dropped} dropped by cap); sanity recall ${(sanity.recall * 100).toFixed(0)}% of ${sanity.meshBlocked} blocked rays`,
    `nav: ${navOut.stats.nodes} nodes, ${navOut.stats.comps} components (largest ${navOut.stats.largest}); zombie spawns ${navOut.zombieSpawns.length}${navOut.stats.picked ? ` (${navOut.stats.picked} auto-picked)` : ''}`,
    `street spots: ${derived.rooms.filter(isStreetSpot).map(r => `${r.name} ${fmt(r.pos)}`).join('; ') || 'none'}`,
  ];
  for (const n of layout.notes) lines.push(`check: ${n}`);
  for (const c of [...merged.changes, ...repaired.changes]) lines.push(`change: ${c}`);
  for (const n of merged.notes) lines.push(`note: ${n}`);
  if (!existing) lines.push('change: created a new manifest from index.html defaults');
  if (!baseline) lines.push('note: no import.json baseline yet; publish values were merged conservatively (existing values kept, additive changes only)');
  console.log(lines.join('\n'));

  if (flags['dry-run']) {
    console.log('dry run: nothing written');
    return;
  }
  mkdirSync(dir, { recursive: true });
  const wrote = [];
  if (writeIfChanged(glbOut, out)) wrote.push(basename(glbOut));
  if (writeIfChanged(manifestPath, manifestText)) wrote.push('map.json');
  if (credits !== null && writeIfChanged(join(dir, 'CREDITS.md'), credits)) wrote.push('CREDITS.md');
  if (writeIfChanged(importPath, importText)) wrote.push('import.json');
  if (writeIfChanged(join(dir, 'nav.json'), navText(navOut.nav))) wrote.push('nav.json');
  if (ensureIndex(id)) wrote.push('../index.json');
  console.log(`maps/${id}: ${wrote.length ? `wrote ${wrote.join(', ')}` : 'all outputs unchanged'}`);
}

if (!ID_RE.test(id)) fail(`map id "${id}" must be lowercase letters, digits and dashes`);
const inboxDir = resolve(inboxArg);
if (!existsSync(inboxDir) || !statSync(inboxDir).isDirectory()) fail(`${inboxDir} is not a directory`);
if (!Number.isFinite(maxBytes) || maxBytes <= 0) fail('--max-mb must be a positive number');

const io = await createIO();
let tmp = null;
try {
  tmp = await snapshotInbox(inboxDir);
  const skipped = readdirSync(tmp).filter(f => SKIP_FILES.has(f));
  if (skipped.length) console.log(`ignoring ${skipped.join(', ')} (relay metadata, not imported)`);
  await runImport(io, tmp);
} catch (e) {
  console.error(`maps-import: ${e.message}`);
  process.exitCode = 1;
} finally {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
