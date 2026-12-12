#!/usr/bin/env node
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateMapManifest, toServerMap } from '../shared/src/map.ts';

const root = resolve(import.meta.dirname, '..');
const mapsDir = resolve(process.env.OH_MAPS_DIR || join(root, 'maps'));
const outFile = join(root, 'server', 'src', 'maps.gen.ts');

function collectMaps(dir) {
  const maps = {};
  const errors = [];
  if (!existsSync(dir)) return { maps, errors };
  for (const id of readdirSync(dir).sort()) {
    const file = join(dir, id, 'map.json');
    if (!existsSync(file)) continue;
    let json;
    try {
      json = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      errors.push(`${id}: ${e.message}`);
      continue;
    }
    const r = validateMapManifest(json);
    if (!r.ok) {
      errors.push(`${id}: ${r.errors.join('; ')}`);
      continue;
    }
    if (r.manifest.id !== id) {
      errors.push(`${id}: manifest id "${r.manifest.id}" does not match folder name`);
      continue;
    }
    if (!existsSync(join(dir, id, r.manifest.glb))) {
      errors.push(`${id}: missing ${r.manifest.glb}`);
      continue;
    }
    const navPath = join(dir, id, 'nav.json');
    let nav = null;
    if (existsSync(navPath)) {
      try {
        const j = JSON.parse(readFileSync(navPath, 'utf8'));
        if (typeof j.cell === 'number' && typeof j.count === 'number' && typeof j.data === 'string') nav = { cell: j.cell, count: j.count, data: j.data };
        else errors.push(`${id}: nav.json is malformed`);
      } catch (e) {
        errors.push(`${id}: nav.json ${e.message}`);
      }
    } else {
      console.warn(`sync-maps: ${id} has no nav.json (zombies disabled there; run pnpm maps:nav ${id})`);
    }
    maps[id] = toServerMap(r.manifest, nav);
  }
  return { maps, errors };
}

const { maps, errors } = collectMaps(mapsDir);
for (const e of errors) console.error(`sync-maps: ${e}`);
if (errors.length > 0) process.exit(1);
const ids = Object.keys(maps);
if (ids.length === 0) console.warn(`sync-maps: no maps found in ${mapsDir}`);
const src = [
  "import type { ServerMap } from '@oh/shared';",
  '',
  `export const MAPS: Record<string, ServerMap> = ${JSON.stringify(maps)};`,
  '',
  `export const MAP_IDS: readonly string[] = ${JSON.stringify(ids)};`,
  '',
].join('\n');
mkdirSync(join(root, 'server', 'src'), { recursive: true });
const prev = existsSync(outFile) ? readFileSync(outFile, 'utf8') : '';
if (prev !== src) writeFileSync(outFile, src);
console.log(`sync-maps: ${ids.length} map(s): ${ids.join(', ') || 'none'}`);
