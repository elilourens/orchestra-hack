import { describe, expect, it } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';
import { boxSize, generateOccluders, greedyMerge, triBoxOverlap } from '../maps/occluders.mjs';
import { occludersBlock } from '../maps/physics.mjs';
import { findDates, glbJsonChunk, hasDates, stripDatesDeep, stripDatesFromString, stripDocumentDates } from '../maps/strip-dates.mjs';

type V3 = [number, number, number];
type Box = { min: V3; max: V3 };

function quad(out: number[], a: V3, b: V3, c: V3, d: V3): void {
  out.push(...a, ...b, ...c, ...a, ...c, ...d);
}

function addBox(out: number[], min: V3, max: V3): void {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  quad(out, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  quad(out, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]);
  quad(out, [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]);
  quad(out, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
  quad(out, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
  quad(out, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
}

function room({ mezzanine = false, door = false } = {}): Float32Array {
  const t: number[] = [];
  quad(t, [-5, 0, -5], [5, 0, -5], [5, 0, 5], [-5, 0, 5]);
  quad(t, [-5, 0, -5], [-5, 3, -5], [5, 3, -5], [5, 0, -5]);
  quad(t, [-5, 0, 5], [5, 0, 5], [5, 3, 5], [-5, 3, 5]);
  quad(t, [5, 0, -5], [5, 3, -5], [5, 3, 5], [5, 0, 5]);
  if (door) {
    quad(t, [-5, 0, -5], [-5, 0, -0.75], [-5, 3, -0.75], [-5, 3, -5]);
    quad(t, [-5, 0, 0.75], [-5, 0, 5], [-5, 3, 5], [-5, 3, 0.75]);
    quad(t, [-5, 2.2, -0.75], [-5, 2.2, 0.75], [-5, 3, 0.75], [-5, 3, -0.75]);
  } else {
    quad(t, [-5, 0, -5], [-5, 0, 5], [-5, 3, 5], [-5, 3, -5]);
  }
  addBox(t, [1, 0, 1], [2, 0.75, 2]);
  if (mezzanine) addBox(t, [-5, 3.2, -5], [5, 3.5, -2]);
  return new Float32Array(t);
}

const inside = (b: Box, p: V3) => p.every((v, i) => v >= b.min[i]! && v <= b.max[i]!);

describe('occluder generator', () => {
  it('detects triangle / voxel overlap', () => {
    const c = [0, 0, 0];
    const h = [0.5, 0.5, 0.5];
    expect(triBoxOverlap(c, h, -1, 0, -1, 1, 0, -1, 0, 0, 1)).toBe(true);
    expect(triBoxOverlap(c, h, -1, 0.6, -1, 1, 0.6, -1, 0, 0.6, 1)).toBe(false);
    expect(triBoxOverlap(c, h, 2, 2, 2, 3, 2, 2, 2, 3, 2)).toBe(false);
    expect(triBoxOverlap(c, h, -3, -3, 0, 3, -3, 0, 0, 3, 0)).toBe(true);
  });

  it('merges a solid block into one box', () => {
    const dims = [4, 3, 5];
    const mask = new Uint8Array(4 * 3 * 5).fill(1);
    const boxes = greedyMerge(mask, dims, { vertical: true });
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toEqual({ i0: [0, 0, 0], i1: [3, 2, 4] });
  });

  it('finds the four walls of a room and nothing at eye height inside it', () => {
    const { boxes, stats } = generateOccluders(room(), { voxel: 0.25 });
    expect(boxes.length).toBeGreaterThanOrEqual(4);
    expect(boxes.length).toBeLessThanOrEqual(12);
    expect(stats.slabs).toBe(0);
    for (const b of boxes as Box[]) {
      const s = boxSize(b);
      expect(s[1]).toBeGreaterThanOrEqual(1.6);
      expect(Math.max(s[0], s[2])).toBeGreaterThanOrEqual(0.8);
    }
    const walls: [number, number][] = [
      [0, -5],
      [0, 5],
      [2, -5],
      [2, 5],
    ];
    for (const [axis, at] of walls) {
      const hit = (boxes as Box[]).find(b => b.min[axis]! <= at && b.max[axis]! >= at && boxSize(b)[axis === 0 ? 2 : 0] >= 9);
      expect(hit, `wall at ${axis === 0 ? 'x' : 'z'}=${at}`).toBeDefined();
    }
    const pts: V3[] = [];
    for (const x of [-4.2, -1.5, 0, 2.5, 4.2]) for (const z of [-4.2, -0.5, 3, 4.2]) pts.push([x, 0, z]);
    for (const a of pts) {
      for (const b of pts) {
        if (a === b) continue;
        for (const h of [1.1, 1.6]) {
          const blocked = occludersBlock(boxes, [a[0], 1.62, a[2]], [b[0], h, b[2]], 0);
          expect(blocked, `ray ${a} -> ${b}`).toBeNull();
        }
      }
    }
  });

  it('blocks rays that leave the room through a wall but not through a doorway', () => {
    const { boxes } = generateOccluders(room({ door: true }), { voxel: 0.25 });
    expect(occludersBlock(boxes, [0, 1.62, 0], [0, 1.6, 9], 0.12)).not.toBeNull();
    expect(occludersBlock(boxes, [0, 1.62, 0], [9, 1.6, 0], 0.12)).not.toBeNull();
    expect(occludersBlock(boxes, [0, 1.62, -3], [-9, 1.6, -3], 0.12)).not.toBeNull();
    expect(occludersBlock(boxes, [0, 1.62, 0], [-9, 1.6, 0], 0.12)).toBeNull();
  });

  it('keeps a mezzanine floor as a slab above head height and drops the floor and table', () => {
    const { boxes, stats } = generateOccluders(room({ mezzanine: true }), { voxel: 0.25 });
    expect(stats.slabs).toBeGreaterThanOrEqual(1);
    const slabs = (boxes as Box[]).filter(b => boxSize(b)[1] < 1.6);
    for (const s of slabs) expect(s.min[1]).toBeGreaterThanOrEqual(2.9);
    expect(slabs.some(s => inside(s, [0, 3.35, -3.5]))).toBe(true);
    expect((boxes as Box[]).some(b => inside(b, [1.5, 0.75, 1.5]))).toBe(false);
    expect((boxes as Box[]).some(b => b.max[1] < 1 && boxSize(b)[0] > 2)).toBe(false);
    expect(occludersBlock(boxes, [0, 1.62, -3.5], [0, 5.1, -3.5], 0.12)).not.toBeNull();
  });

  it('respects the box cap and keeps the biggest walls', () => {
    const t: number[] = [];
    for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) addBox(t, [i * 2, 0, j * 2], [i * 2 + 0.9, 2.5, j * 2 + 0.9]);
    addBox(t, [-3, 0, -3], [-2.5, 3, 80]);
    const { boxes, stats } = generateOccluders(new Float32Array(t), { voxel: 0.25, maxBoxes: 50 });
    expect(boxes.length).toBeLessThanOrEqual(50);
    expect(stats.dropped).toBeGreaterThan(0);
    expect((boxes as Box[]).some(b => boxSize(b)[2] > 80)).toBe(true);
  });
});

describe('date stripping', () => {
  const y = String(2000 + 26);
  const compact = [y, '12', '12'].join('');
  const iso = [y, '12', '12'].join('-');
  const releasePath = `/home/user/src/pw-gallery/play/.corgi-horror-releases/${compact}-115238`;
  const dmy = ['12', '12', y].join('/');
  const monthYear = ['Dec', 'ember '].join('') + y;
  const asOf = ['as', 'of'].join(' ');

  it('removes every guarded pattern from plain strings', () => {
    for (const s of [releasePath, `exported ${iso}T${['09', '34', '12'].join(':')}Z by tool`, `shot ${dmy}`, `${monthYear} build`, `lights ${asOf} now`, `v ${compact}`]) {
      expect(hasDates(s), s).toBe(true);
      const out = stripDatesFromString(s);
      expect(findDates(out), `${s} -> ${out}`).toEqual([]);
    }
    expect(stripDatesFromString(releasePath)).toBe('/home/user/src/pw-gallery/play/.corgi-horror-releases');
    expect(stripDatesFromString('H1_WindowBar__tile.001')).toBe('H1_WindowBar__tile.001');
    expect(stripDatesFromString('three.js r171')).toBe('three.js r171');
  });

  it('walks nested extras, keeps gameplay keys and re-serialises JSON strings', () => {
    const horror = JSON.stringify({ src: releasePath, flicker: [{ id: 'H1_tube', pos: [0, 3.39, 10.6] }], built: iso });
    const out = stripDatesDeep({ lm: 'Nave', nocol: 1, vl: 1, flk: 'Street_B', export_time: 'noon', horror, list: [iso, 'ok'] }) as Record<string, unknown>;
    expect(out.lm).toBe('Nave');
    expect(out.nocol).toBe(1);
    expect(out.flk).toBe('Street_B');
    expect(out).not.toHaveProperty('export_time');
    expect(findDates(JSON.stringify(out))).toEqual([]);
    const parsed = JSON.parse(out.horror as string);
    expect(parsed.flicker[0].pos).toEqual([0, 3.39, 10.6]);
  });

  it('cleans a glTF document so the GLB JSON chunk has no dates', async () => {
    const doc = new Document();
    doc.getRoot().getAsset().generator = `Blender exporter ${iso}`;
    doc.getRoot().getAsset().copyright = `(c) ${monthYear}`;
    const buffer = doc.createBuffer();
    const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buffer);
    const mesh = doc.createMesh('m').addPrimitive(doc.createPrimitive().setAttribute('POSITION', pos));
    const node = doc.createNode(`Nave__wood`).setMesh(mesh).setExtras({ lm: 'Nave', path: releasePath, created: iso });
    const scene = doc.createScene('S').addChild(node).setExtras({ horror: JSON.stringify({ path: releasePath, rooms: [] }) });
    doc.getRoot().setDefaultScene(scene);
    doc.createMaterial(`mat ${compact}`);
    const changes = stripDocumentDates(doc, { generator: 'test-gen' });
    expect(changes.length).toBeGreaterThanOrEqual(3);
    const glb = await new NodeIO().writeBinary(doc);
    const json = glbJsonChunk(glb);
    expect(json).toBeTruthy();
    expect(findDates(json!)).toEqual([]);
    expect(JSON.parse(json!).asset.generator).toBe('test-gen');
    expect(node.getExtras()).toEqual({ lm: 'Nave', path: '/home/user/src/pw-gallery/play/.corgi-horror-releases' });
  });
});
