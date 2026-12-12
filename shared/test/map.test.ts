import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inBounds, pickSpawn, toServerMap, validateMapManifest } from '../src/index.ts';

const base = () => ({
  id: 'test-map',
  name: 'Test Map',
  glb: 'map.glb',
  spawns: [
    { pos: [0, 0, 0], yaw: 0 },
    { pos: [10, 0, 0], yaw: 3.14 },
  ],
  collision: { source: 'render', excludePrefixes: ['Ceilings'] },
  teleports: [{ id: 'a', from: { min: [0, 0, 0], max: [1, 2, 1] }, to: { pos: [5, 0, 5], yaw: 0 } }],
  lighting: { exposure: 1, ambient: { sky: '#ffffff', ground: '#222222', intensity: 1 } },
  fog: { type: 'exp2', color: '#334433', density: 0.05 },
  post: { bloom: true, grade: 'horror' },
  bounds: { min: [-20, -5, -20], max: [20, 10, 20] },
  killZ: -4,
  occluders: [{ min: [2, 0, -1], max: [3, 3, 1] }],
});

describe('validateMapManifest', () => {
  it('accepts a minimal manifest and fills defaults', () => {
    const r = validateMapManifest(base());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.manifest.spawns[0]?.team).toBe('ffa');
    expect(r.manifest.post.vignette).toBe(0);
    expect(r.manifest.collision.hideColliders).toBe(true);
    expect(r.manifest.camera.fov).toBe(75);
  });

  it('reports every problem with a path', () => {
    const bad = { ...base(), id: 'Bad Id', glb: '../x.glb', spawns: [{ pos: [0, 0], yaw: 'x' }], killZ: 50, fog: { type: 'soup' } };
    const r = validateMapManifest(bad);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const joined = r.errors.join('\n');
    expect(joined).toContain('id:');
    expect(joined).toContain('glb:');
    expect(joined).toContain('spawns:');
    expect(joined).toContain('spawns[0].pos');
    expect(joined).toContain('killZ');
    expect(joined).toContain('fog.type');
  });

  it('rejects spawns outside the bounds and bad regexes', () => {
    const m = base();
    m.spawns[1] = { pos: [100, 0, 0], yaw: 0 };
    const r = validateMapManifest({ ...m, collision: { source: 'render', excludePrefixes: [], excludePattern: '(' } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some(e => e.startsWith('spawns[1]'))).toBe(true);
    expect(r.errors.some(e => e.startsWith('collision.excludePattern'))).toBe(true);
  });

  it('requires a node name for node collision', () => {
    const r = validateMapManifest({ ...base(), collision: { source: 'node', excludePrefixes: [] } });
    expect(r.ok).toBe(false);
  });

  it('derives server data and bounds checks', () => {
    const r = validateMapManifest(base());
    if (!r.ok) throw new Error('invalid');
    const s = toServerMap(r.manifest);
    expect(s.occluders).toHaveLength(1);
    expect(inBounds(s, 0, 0, 0)).toBe(true);
    expect(inBounds(s, 0, -4.5, 0)).toBe(false);
    expect(inBounds(s, 30, 0, 0)).toBe(false);
    const far = pickSpawn(s, [{ x: 0, z: 0 }], 1);
    expect(far.pos[0]).toBe(10);
  });

  it('validates every shipped map folder', () => {
    const mapsDir = resolve(import.meta.dirname, '../../maps');
    const ids = existsSync(mapsDir) ? readdirSync(mapsDir).filter(d => existsSync(join(mapsDir, d, 'map.json'))) : [];
    for (const id of ids) {
      const r = validateMapManifest(JSON.parse(readFileSync(join(mapsDir, id, 'map.json'), 'utf8')));
      if (!r.ok) throw new Error(`${id}: ${r.errors.join('; ')}`);
      expect(r.manifest.id).toBe(id);
      expect(existsSync(join(mapsDir, id, r.manifest.glb))).toBe(true);
    }
  });
});
