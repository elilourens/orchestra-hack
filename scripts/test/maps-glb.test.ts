import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateMapManifest } from '../../shared/src/map.ts';
import { buildCollisionSoup } from '../maps/collision.mjs';
import { buildBVH } from '../maps/physics.mjs';
import { findDatesInJson, glbJsonChunk } from '../maps/strip-dates.mjs';
import { loadWithThree } from '../maps/three-load.mjs';
import { validateLayout } from '../maps/validate.mjs';

const mapsDir = resolve(import.meta.dirname, '../../maps');
const ids = existsSync(mapsDir) ? readdirSync(mapsDir).filter(d => existsSync(join(mapsDir, d, 'map.json'))) : [];

describe.each(ids)('shipped map %s', id => {
  const raw = JSON.parse(readFileSync(join(mapsDir, id, 'map.json'), 'utf8'));
  const r = validateMapManifest(raw);
  if (!r.ok) throw new Error(r.errors.join('; '));
  const manifest = r.manifest;
  const bytes = readFileSync(join(mapsDir, id, manifest.glb));

  it('has a date-free, meshopt-compressed GLB JSON chunk', () => {
    const json = glbJsonChunk(bytes);
    expect(json).toBeTruthy();
    expect(findDatesInJson(json!)).toEqual([]);
    expect(JSON.parse(json!).extensionsUsed).toContain('EXT_meshopt_compression');
  });

  it('loads in three.js GLTFLoader with lightmap holders and uv1 intact', async () => {
    const three = await loadWithThree(bytes);
    expect(three.meshes.length).toBeGreaterThan(50);
    expect(three.tris).toBeGreaterThan(10000);
    const prefix = manifest.lighting.lightmap?.holderPrefix ?? 'LMHOLD_';
    expect(three.holders.some(n => n.startsWith(prefix))).toBe(true);
    expect(three.uv1).toBeGreaterThan(50);
    for (const m of three.meshes) expect(m.name).not.toBe('');
    if (manifest.lighting.lightmap?.keyFrom === 'userData') {
      const key = manifest.lighting.lightmap.userDataKey!;
      expect(three.userDataKeys[key]).toBeGreaterThan(0);
    } else {
      expect(three.meshes.some(m => m.name.startsWith('Exterior__'))).toBe(true);
    }
  });

  it('has valid spawns, teleports and a clear duel line between spawns 0 and 1', async () => {
    const three = await loadWithThree(bytes);
    const soup = buildCollisionSoup(three.gltf.scene, manifest.collision);
    const bvh = buildBVH(soup.positions, soup.solids);
    const res = validateLayout(manifest, bvh, manifest.occluders);
    expect(res.errors).toEqual([]);
    expect(manifest.occluders.length).toBeGreaterThan(20);
    expect(manifest.occluders.length).toBeLessThanOrEqual(300);
  });
});
