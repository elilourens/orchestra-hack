#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dir = join(root, 'forge', 'starter', 'weapons');
const outFile = join(root, 'shared', 'src', 'forgeStarters.gen.ts');
const entries = [];
for (const f of existsSync(dir) ? readdirSync(dir).sort() : []) {
  if (!f.endsWith('.json')) continue;
  const meta = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(meta.slug ?? '') || !meta.stats || !existsSync(join(dir, `${meta.slug}.glb`))) continue;
  const muzzle = Array.isArray(meta.attach?.muzzle) && meta.attach.muzzle.length === 3 ? meta.attach.muzzle.map(Number) : [0, 0.05, -0.5];
  entries.push({ slug: meta.slug, muzzle, raw: meta.stats });
}
const src = [
  "import type { StarterRaw } from './starters.ts';",
  '',
  `export const FORGE_STARTER_RAW: readonly StarterRaw[] = ${JSON.stringify(entries.map(e => ({ key: e.slug, muzzle: e.muzzle, raw: e.raw })))};`,
  '',
].join('\n');
const prev = existsSync(outFile) ? readFileSync(outFile, 'utf8') : '';
if (prev !== src) writeFileSync(outFile, src);
console.log(`sync-starters: ${entries.length} forge starter weapon(s)`);
