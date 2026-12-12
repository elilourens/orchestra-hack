import { describe, expect, it } from 'vitest';
import { validateMapManifest } from '../../shared/src/map.ts';
import { deriveFromHtml, isStreetSpot, linearToSrgbHex } from '../maps/html-derive.mjs';
import { buildExcludePattern, mergeManifest, mergeSet, parseExcludePattern } from '../maps/merge.mjs';
import { buildBVH, insideSolid } from '../maps/physics.mjs';
import { cleanCredits } from '../maps/pipeline.mjs';
import { repairLayout } from '../maps/repair.mjs';
import { findDates } from '../maps/strip-dates.mjs';
import { validateLayout } from '../maps/validate.mjs';

type V3 = [number, number, number];

const existing = () => ({
  id: 'corgi-cafe',
  name: 'Corgi Cafe',
  glb: 'map.glb',
  spawns: [
    { pos: [11, 0, 8] as V3, yaw: 1.7258, team: 'ffa' },
    { pos: [3, 0.03, 9.25] as V3, yaw: -1.4158, team: 'ffa' },
    { pos: [-0.6, 0, 5.4] as V3, yaw: 0, team: 'ffa' },
    { pos: [-12.25, 0, 8.25] as V3, yaw: -1.5708, team: 'ffa' },
  ],
  collision: { source: 'render', excludePrefixes: ['Ceilings', 'Exterior', 'LMHOLD_'], excludePattern: '^(bulb|shade)$', hideColliders: true },
  teleports: [{ id: 'nave-to-loft', from: { min: [3.6, 0, -8.6] as V3, max: [4.6, 2, -7.6] as V3 }, to: { pos: [7, 3.5, -12] as V3, yaw: -1.5708 } }],
  lighting: { exposure: 0.8, toneMapping: 'agx', ambient: { sky: '#ffe2c4', ground: '#3a2a1e', intensity: 0.6 }, envIntensity: 1, background: '#0e0806' },
  fog: { type: 'exp2', color: '#f3e4cd', density: 0.004, near: 1, far: 900 },
  post: { bloom: true, bloomStrength: 0.36, bloomRadius: 0.55, bloomThreshold: 1.5, grade: 'warm', vignette: 0.38, grain: 0, saturation: 1.3, contrast: 1.5 },
  bounds: { min: [-16.5, -6, -16.5] as V3, max: [16.5, 14, 16.5] as V3 },
  killZ: -4,
  occluders: [{ min: [0, 0, 0] as V3, max: [1, 3, 4] as V3 }],
  dressing: [],
  hidePrefixes: [],
  camera: { near: 0.05, far: 900, fov: 62 },
});

const derived = (over: Record<string, unknown> = {}) => ({
  name: 'Corgi Cafe: glossy walk',
  look: { exposure: 0.72 },
  rooms: [
    { name: 'Window Bar', pos: [-13.6, 0, 8.6], look: [6, 1.7, 12.4] },
    { name: 'Counter Hall', pos: [-0.6, 0, 5.4], look: [-0.6, 1.5, -2] },
    { name: 'Roof Terrace', pos: [-4.8, 0, -7], look: [-11.5, 1.5, -12.5] },
    { name: 'Street: Cafe Door', pos: [-12.4, 0, 17.4], look: [16, 4, 23], key: '9' },
  ],
  collision: { rooms: ['Ceilings', 'Roof_Glass', 'Exterior', 'LMHOLD_'], mkExact: ['bulb', 'shade'], mkPrefix: ['decor'], nocolFlag: null, colliderFlag: null },
  hidePrefixes: ['Street__'],
  fields: {
    lighting: { exposure: 0.72, toneMapping: 'agx', background: '#0e0806' },
    fog: { type: 'exp2', density: 0.004, color: '#f3e4cd', near: 1, far: 900 },
    post: { bloom: true, bloomStrength: 0.36, grade: 'warm' },
    camera: { near: 0.05, far: 900, fov: 62 },
  },
  bounds: { min: [-33.5, -6, -16.5], max: [33.5, 14, 61.5] },
  ...over,
});

describe('mergeManifest without a baseline', () => {
  const r = mergeManifest(existing(), derived(), null);
  const m = r.manifest;

  it('preserves identity, existing spawns, teleports and hand-tuned look values', () => {
    expect(m.id).toBe('corgi-cafe');
    expect(m.name).toBe('Corgi Cafe');
    expect(m.spawns.slice(0, 4)).toEqual(existing().spawns);
    expect(m.teleports).toEqual(existing().teleports);
    expect(m.lighting.exposure).toBe(0.8);
    expect(m.lighting.ambient).toEqual(existing().lighting.ambient);
    expect(m.camera).toEqual(existing().camera);
    expect(r.notes.some((n: string) => n.startsWith('lighting.exposure: kept 0.8'))).toBe(true);
  });

  it('adds only unrepresented street spots as spawns and asks for street teleports', () => {
    expect(m.spawns).toHaveLength(5);
    expect(m.spawns[4].pos).toEqual([-12.4, 0, 17.4]);
    expect(m.spawns[4].yaw).toBeCloseTo(Math.atan2(-(16 + 12.4), -(23 - 17.4)), 3);
    expect(r.addedSpawns).toEqual([4]);
    expect(r.wantTeleports.map((s: { name: string }) => s.name)).toEqual(['Street: Cafe Door']);
  });

  it('unions collision exclusions, hide prefixes and bounds', () => {
    expect(m.collision.excludePrefixes).toEqual(['Ceilings', 'Exterior', 'LMHOLD_', 'Roof_Glass']);
    expect(m.collision.excludePattern).toBe('^(bulb|shade)$|^(decor)');
    expect(new RegExp(m.collision.excludePattern).test('decor_art')).toBe(true);
    expect(new RegExp(m.collision.excludePattern).test('bulbs')).toBe(false);
    expect(m.hidePrefixes).toEqual(['Street__']);
    expect(m.bounds).toEqual({ min: [-33.5, -6, -16.5], max: [33.5, 14, 61.5] });
    expect(m.occluders).toEqual(existing().occluders);
    expect(Object.keys(m)).toEqual(Object.keys(existing()));
    expect(validateMapManifest(m).ok).toBe(true);
  });
});

describe('mergeManifest with a baseline from the previous import', () => {
  it('is a no-op when the publish did not change', () => {
    const d = derived();
    const once = mergeManifest(existing(), d, null).manifest;
    const twice = mergeManifest(once, d, d);
    expect(twice.manifest).toEqual(once);
    expect(twice.changes).toEqual([]);
    expect(twice.wantTeleports).toEqual([]);
  });

  it('ports changed publish values and follows moved spots, keeping untouched values', () => {
    const base = derived();
    const once = mergeManifest(existing(), base, null).manifest;
    once.lighting.exposure = 0.9;
    once.fog.density = 0.01;
    const next = derived({
      rooms: base.rooms.map(r => (r.name === 'Street: Cafe Door' ? { ...r, pos: [-10, 0, 18] } : r)),
      fields: { ...base.fields, lighting: { ...base.fields.lighting, exposure: 0.66 } },
      collision: { ...base.collision, mkPrefix: [], mkExact: ['bulb', 'shade', 'glow'] },
    });
    const r = mergeManifest(once, next, base);
    expect(r.manifest.lighting.exposure).toBe(0.66);
    expect(r.manifest.fog.density).toBe(0.01);
    expect(r.manifest.spawns[4].pos).toEqual([-10, 0, 18]);
    expect(r.manifest.spawns).toHaveLength(5);
    expect(r.manifest.collision.excludePattern).toBe('^(bulb|shade|glow)$');
    expect(r.changes.some((c: string) => c.includes('ported publish change 0.72 -> 0.66'))).toBe(true);
  });

  it('creates a complete manifest for a new map from the derived defaults', () => {
    const d = derived({ rooms: Array.from({ length: 9 }, (_, i) => ({ name: `Room ${i}`, pos: [i * 3, 0, 0], look: [i * 3, 1.6, -5] })) });
    const r = mergeManifest(null, d, null, { id: 'new-map' });
    expect(r.manifest.id).toBe('new-map');
    expect(r.manifest.name).toBe('Corgi Cafe: glossy walk');
    expect(r.manifest.spawns).toHaveLength(9);
    expect(r.manifest.lighting.exposure).toBe(0.72);
    expect(r.manifest.lighting.ambient.intensity).toBe(1);
    expect(validateMapManifest(r.manifest).ok).toBe(true);
  });
});

describe('merge helpers', () => {
  it('three-way merges sets', () => {
    expect(mergeSet(['a', 'b', 'x'], ['a', 'c'], ['a', 'b'])).toEqual(['a', 'x', 'c']);
    expect(mergeSet(['a'], ['a', 'b'], null)).toEqual(['a', 'b']);
  });

  it('round-trips canonical exclude patterns and flags custom ones', () => {
    const p = parseExcludePattern('^(bulb|shade|ceil_)');
    expect(p).toEqual({ exact: [], prefix: ['bulb', 'shade', 'ceil_'], canonical: true });
    expect(buildExcludePattern(['a.b'], ['c'])).toBe('^(a\\.b)$|^(c)');
    expect(parseExcludePattern(buildExcludePattern(['a.b'], ['c']))).toEqual({ exact: ['a.b'], prefix: ['c'], canonical: true });
    expect(parseExcludePattern('glow.*tube').canonical).toBe(false);
  });
});

describe('deriveFromHtml', () => {
  const html = [
    '<title>Test Cafe (walk)</title>',
    '<script type="module">',
    "const LOOK = { exposure: num('exp', 0.9), lmGain: num('lm', 1.5), fog: num('fog', 0.01), bloom: num('bloom', 0.3), vig: num('vig', 0.2), sat: num('sat', 1.1), con: num('con', 1.2), fogCol: [0.5, 0.5, 0.5] };",
    'const K_LM = 2.0;',
    'const ROOMS = [',
    "  { name: 'Hall', pos: [0, 0, 0], look: [0, 1.6, -5] },",
    "  { name: 'Street: Door', pos: [0, 0, 20], look: [5, 1.6, 20], key: '9' },",
    '];',
    'const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 300);',
    'scene.fog = new THREE.FogExp2(FOGC.clone(), LOOK.fog);',
    "if (o.name.startsWith('LMHOLD_')) holders.push(o);",
    'const ext = room === \'Exterior\';',
    'const heading = "collision (BVH over everything)";',
    'for (const o of meshes) {',
    "  if (['Ceilings', 'Exterior'].includes(room) || mk === 'bulb' || mk.startsWith('decor')) continue;",
    '}',
    'bvh = new MeshBVH(g);',
    "meshes.forEach(o => { if (roomOf(o.name) === 'Street') o.visible = false; });",
    '</script>',
  ].join('\n');
  const d = deriveFromHtml(html, { nodeNames: ['LMHOLD_INT', 'Hall__floor'] });

  it('reads tunables, rooms, collision and hidden-collider rules', () => {
    expect(d.name).toBe('Test Cafe');
    expect(d.fields.lighting.exposure).toBe(0.9);
    expect(d.fields.lighting.lightmap).toEqual({ holderPrefix: 'LMHOLD_', decodeK: 2, intensity: 1.5, keyFrom: 'room', defaultKey: 'INT', roomKeys: { Exterior: 'EXT' } });
    expect(d.fields.fog).toEqual({ type: 'exp2', density: 0.01, color: linearToSrgbHex([0.5, 0.5, 0.5]), near: 1, far: 300 });
    expect(d.fields.camera).toEqual({ near: 0.1, far: 300, fov: 70 });
    expect(d.rooms.map((r: { name: string }) => r.name)).toEqual(['Hall', 'Street: Door']);
    expect(d.rooms.map(isStreetSpot)).toEqual([false, true]);
    expect(d.collision.rooms).toEqual(['Ceilings', 'Exterior', 'LMHOLD_']);
    expect(d.collision.mkExact).toEqual(['bulb']);
    expect(d.collision.mkPrefix).toEqual(['decor']);
    expect(d.hidePrefixes).toEqual(['Street__']);
  });
});

describe('cleanCredits', () => {
  it('drops html comments and dates and points at the shipped glb', () => {
    const open = String.fromCharCode(60, 33, 45, 45);
    const y = String(2000 + 26);
    const date = `${y}-0${3}-1${4}`;
    const src = `# Credits\n\n${open} relayed ${date} -->\nShips in \`x_y.glb\`. Updated ${date}.\n\n\n\n- Item\n`;
    const out = cleanCredits(src, 'x_y.glb');
    expect(out).not.toContain(open);
    expect(findDates(out)).toEqual([]);
    expect(out).toContain('`map.glb` (built from `x_y.glb`)');
    expect(out).not.toMatch(/\n{3,}/);
    expect(out.endsWith('- Item\n')).toBe(true);
  });
});

function quad(out: number[], a: V3, b: V3, c: V3, d: V3): void {
  out.push(...a, ...b, ...c, ...a, ...c, ...d);
}

function box(out: number[], min: V3, max: V3): void {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  quad(out, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  quad(out, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]);
  quad(out, [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]);
  quad(out, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
  quad(out, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
  quad(out, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
}

describe('repairLayout on synthetic geometry', () => {
  const t: number[] = [];
  quad(t, [-12, 0, -8], [12, 0, -8], [12, 0, 8], [-12, 0, 8]);
  quad(t, [-12, 0, -8], [-12, 4, -8], [12, 4, -8], [12, 0, -8]);
  quad(t, [-12, 0, 8], [12, 0, 8], [12, 4, 8], [-12, 4, 8]);
  quad(t, [-12, 0, -8], [-12, 0, 8], [-12, 4, 8], [-12, 4, -8]);
  quad(t, [12, 0, -8], [12, 4, -8], [12, 4, 8], [12, 0, 8]);
  const solidStart = t.length;
  box(t, [-1, 0, -1], [1, 2.5, 1]);
  const positions = new Float32Array(t);
  const solids = [{ name: 'Room__pillar', start: solidStart, count: t.length - solidStart, positions, min: [-1, 0, -1], max: [1, 2.5, 1] }];
  const bvh = buildBVH(positions, solids);
  const spawn = (pos: V3) => ({ pos, yaw: 0, team: 'ffa' });
  const manifest = {
    ...existing(),
    spawns: [spawn([-4.5, 0, 0]), spawn([4.5, 0, 0]), spawn([0, 0, 0]), spawn([-9, 0, 5]), spawn([9, 0, 5]), spawn([-9, 0, -5]), spawn([9, 0, -5]), spawn([0, 0, 6]), spawn([0, 0, -6])],
    teleports: [],
    bounds: { min: [-13, -6, -9] as V3, max: [13, 10, 9] as V3 },
    occluders: [],
  };

  it('nudges blocked spawns, re-picks a blocked duel pair and passes validation', () => {
    expect(insideSolid(bvh, 0, 1, 0)).toBe('Room__pillar');
    const r = repairLayout(manifest, bvh, [], {});
    expect(r.errors).toEqual([]);
    expect(r.changes.some((c: string) => c.startsWith('spawns 0/1: re-picked'))).toBe(true);
    expect(r.changes.some((c: string) => c.startsWith('spawns[2]: nudged'))).toBe(true);
    const res = validateLayout(r.manifest, bvh, []);
    expect(res.errors).toEqual([]);
    const again = repairLayout(r.manifest, bvh, [], {});
    expect(again.changes).toEqual([]);
    expect(again.manifest).toEqual(r.manifest);
  });
});
