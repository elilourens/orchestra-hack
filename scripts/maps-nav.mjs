#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { validateMapManifest } from '../shared/src/map.ts';
import { buildCollisionSoup } from './maps/collision.mjs';
import { buildMapNav, writeNavIfChanged } from './maps/nav.mjs';
import { buildBVH } from './maps/physics.mjs';
import { formatManifest } from './maps/pipeline.mjs';
import { loadWithThree } from './maps/three-load.mjs';

const root = resolve(import.meta.dirname, '..');
const mapsDir = join(root, 'maps');
const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'reset-spawns': { type: 'boolean', default: false },
    'zombie-spawns': { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (flags.help) {
  console.log('usage: node scripts/maps-nav.mjs [id...] [--reset-spawns] [--zombie-spawns N]\n  builds maps/<id>/nav.json (zombie nav grid) from the map collision and fills zombieSpawns in map.json when missing or invalid');
  process.exit(0);
}

const ids = positionals.length ? positionals : readdirSync(mapsDir).filter(d => existsSync(join(mapsDir, d, 'map.json'))).sort();
let failed = 0;
for (const id of ids) {
  try {
    const dir = join(mapsDir, id);
    const raw = JSON.parse(readFileSync(join(dir, 'map.json'), 'utf8'));
    const v = validateMapManifest(raw);
    if (!v.ok) throw new Error(`invalid map.json: ${v.errors.join('; ')}`);
    const manifest = v.manifest;
    if (flags['reset-spawns']) manifest.zombieSpawns = [];
    const three = await loadWithThree(readFileSync(join(dir, manifest.glb)));
    const soup = buildCollisionSoup(three.gltf.scene, manifest.collision);
    const bvh = buildBVH(soup.positions, soup.solids);
    const count = flags['zombie-spawns'] ? Number(flags['zombie-spawns']) : undefined;
    const t0 = Date.now();
    const { nav, zombieSpawns, stats } = buildMapNav(bvh, manifest, { id, zombieSpawnCount: count });
    const wroteNav = writeNavIfChanged(dir, nav);
    const next = { ...raw, zombieSpawns };
    const text = formatManifest(next);
    const wroteManifest = readFileSync(join(dir, 'map.json'), 'utf8') !== text;
    if (wroteManifest) writeFileSync(join(dir, 'map.json'), text);
    console.log(`${id}: nav ${stats.nodes} nodes in ${stats.comps} components (largest ${stats.largest})${stats.truncated ? ' TRUNCATED' : ''}, ${((Date.now() - t0) / 1000).toFixed(1)} s; zombie spawns ${zombieSpawns.length}${stats.picked ? ` (${stats.picked} auto-picked)` : ''}; ${wroteNav ? 'wrote' : 'kept'} nav.json, ${wroteManifest ? 'wrote' : 'kept'} map.json`);
  } catch (e) {
    failed++;
    console.error(`maps-nav: ${id}: ${e.message}`);
  }
}
if (failed) process.exit(1);
