import { describe, expect, it } from 'vitest';
import { TRI_BUDGET_MAX } from '@oh/shared';
import { type FitPart, findFloating, partBox, runFit, snapFloatingParts, TOUCH_EPS } from '../src/kit/fit.ts';
import { boxGap } from '../src/geometry/math.ts';
import { sphere } from '../src/geometry/prims.ts';
import { boxPiece } from './helpers.ts';

function gun(): FitPart[] {
  return [
    { id: 'body', slot: 'body', parent: undefined, pieces: [boxPiece([0.06, 0.1, 0.5], [0, 0.05, -0.1])] },
    { id: 'barrel', slot: 'barrel', parent: 'body', pieces: [boxPiece([0.03, 0.03, 0.3], [0, 0.06, -0.5])] },
    { id: 'grip', slot: 'grip', parent: 'body', pieces: [boxPiece([0.04, 0.12, 0.05], [0, -0.06, 0.02])] },
  ];
}

describe('fit check', () => {
  it('accepts a well-formed weapon', async () => {
    const out = await runFit(gun(), { weaponClass: 'rifle' });
    expect(out.report.ok).toBe(true);
    expect(out.report.snapped).toBe(0);
    expect(out.report.issues.filter(i => i.code === 'floating')).toHaveLength(0);
    expect(out.attach.grip).toEqual([0, 0, 0]);
    expect(out.attach.muzzle[2]).toBeLessThan(-0.5);
    expect(out.report.size[2]).toBeGreaterThanOrEqual(0.6);
  });

  it('detects floating parts and groups that only touch each other', () => {
    const parts = gun();
    parts.push({ id: 'gear', slot: 'deco', parent: 'body', pieces: [boxPiece([0.02, 0.02, 0.02], [0.3, 0.05, 0])] });
    parts.push({ id: 'gear2', slot: 'deco', parent: 'gear', pieces: [boxPiece([0.02, 0.02, 0.02], [0.32, 0.05, 0])] });
    const floating = findFloating(parts).map(f => f.id).sort();
    expect(floating).toEqual(['gear', 'gear2']);
  });

  it('snaps a floating part onto its parent and counts it', async () => {
    const parts = gun();
    parts.push({ id: 'scope', slot: 'sight', parent: 'body', pieces: [boxPiece([0.03, 0.04, 0.15], [0, 0.25, -0.1])] });
    const body = parts[0]!;
    expect(boxGap(partBox(parts[3]!), partBox(body))).toBeGreaterThan(0.05);
    const res = snapFloatingParts(parts);
    expect(res.snapped).toEqual(['scope']);
    const gap = boxGap(partBox(parts[3]!), partBox(body));
    expect(gap).toBeLessThanOrEqual(TOUCH_EPS);
    const scope = partBox(parts[3]!);
    expect(scope.min[1]).toBeGreaterThan(0.09);
    expect(scope.min[1]).toBeLessThan(0.1 + 1e-6);

    const fresh = gun();
    fresh.push({ id: 'scope', slot: 'sight', parent: 'body', pieces: [boxPiece([0.03, 0.04, 0.15], [0, 0.25, -0.1])] });
    const out = await runFit(fresh, { weaponClass: 'rifle' });
    expect(out.report.snapped).toBe(1);
    expect(out.report.ok).toBe(true);
    expect(out.report.issues.some(i => i.code === 'floating' && i.part === 'scope')).toBe(true);
    expect(out.report.issues.some(i => i.code === 'snapped' && i.part === 'scope')).toBe(true);
    expect(findFloating(out.parts)).toHaveLength(0);
  });

  it('moves the descendants of a snapped part along with it', () => {
    const parts = gun();
    parts.push({ id: 'pipe', slot: 'deco', parent: 'body', pieces: [boxPiece([0.02, 0.02, 0.2], [0.2, 0.05, -0.1])] });
    parts.push({ id: 'valve', slot: 'deco', parent: 'pipe', pieces: [boxPiece([0.02, 0.04, 0.02], [0.2, 0.08, -0.1])] });
    const before = partBox(parts[4]!).min[0] - partBox(parts[3]!).min[0];
    const res = snapFloatingParts(parts);
    expect(res.snapped.sort()).toEqual(['pipe', 'valve']);
    expect(partBox(parts[4]!).min[0] - partBox(parts[3]!).min[0]).toBeCloseTo(before, 6);
    expect(findFloating(parts)).toHaveLength(0);
  });

  it('reports a floating part as fatal when snapping is off', async () => {
    const parts = gun();
    parts.push({ id: 'orb', slot: 'deco', parent: 'body', pieces: [boxPiece([0.02, 0.02, 0.02], [0, 0.4, 0])] });
    const out = await runFit(parts, { weaponClass: 'rifle', snap: false });
    expect(out.report.ok).toBe(false);
    expect(out.report.snapped).toBe(0);
  });

  it('flags buried parts', async () => {
    const parts = gun();
    parts.push({ id: 'hidden', slot: 'deco', parent: 'body', pieces: [boxPiece([0.02, 0.02, 0.02], [0, 0.05, -0.1])] });
    const out = await runFit(parts, { weaponClass: 'rifle' });
    expect(out.report.issues.some(i => i.code === 'buried' && i.part === 'hidden')).toBe(true);
  });

  it('re-centres the grip and checks the muzzle', async () => {
    const parts = gun();
    for (const p of parts) for (const pc of p.pieces) for (let i = 0; i < pc.geom.pos.length; i += 3) pc.geom.pos[i + 1] = pc.geom.pos[i + 1]! + 0.3;
    const out = await runFit(parts, { weaponClass: 'rifle' });
    expect(out.report.issues.some(i => i.code === 'grip' && i.detail.includes('re-centred'))).toBe(true);
    const grip = partBox(out.parts.find(p => p.id === 'grip')!);
    expect(grip.min[1]).toBeLessThan(0);
    expect(grip.max[1]).toBeGreaterThan(0);
    expect(out.report.ok).toBe(true);
  });

  it('fails a weapon whose muzzle points backwards', async () => {
    const parts: FitPart[] = [
      { id: 'body', slot: 'body', parent: undefined, pieces: [boxPiece([0.06, 0.1, 0.5], [0, 0.05, 0.2])] },
      { id: 'grip', slot: 'grip', parent: 'body', pieces: [boxPiece([0.04, 0.12, 0.05], [0, -0.06, -0.02])] },
      { id: 'barrel', slot: 'barrel', parent: 'body', pieces: [boxPiece([0.03, 0.03, 0.3], [0, 0.06, 0.6])] },
    ];
    const out = await runFit(parts, { weaponClass: 'rifle' });
    expect(out.report.ok).toBe(false);
    expect(out.report.issues.some(i => i.code === 'muzzle')).toBe(true);
  });

  it('rescales a weapon whose length is outside the class range', async () => {
    const big = await runFit(gun(), { weaponClass: 'pistol' });
    expect(big.report.issues.some(i => i.code === 'scale')).toBe(true);
    expect(big.report.size[2]).toBeLessThanOrEqual(0.5 + 1e-3);
    const parts = gun().map(p => ({ ...p, pieces: p.pieces.map(pc => ({ ...pc, geom: { ...pc.geom, pos: pc.geom.pos.map(v => v * 0.1) } })) }));
    const tiny = await runFit(parts, { weaponClass: 'rifle' });
    expect(tiny.report.size[2]).toBeGreaterThanOrEqual(0.6 - 1e-3);
    expect(tiny.report.ok).toBe(true);
  });

  it('flags absurd bounds', async () => {
    const parts = gun();
    parts.push({ id: 'sail', slot: 'deco', parent: 'body', pieces: [boxPiece([2.2, 0.02, 0.1], [1.13, 0.05, -0.1])] });
    const out = await runFit(parts, { weaponClass: 'rifle' });
    expect(out.report.issues.some(i => i.code === 'bounds')).toBe(true);
    expect(out.report.ok).toBe(false);
  });

  it('decimates meshes over the tri budget', async () => {
    const parts = gun();
    const dense = sphere(0.05, 160, 80);
    for (let i = 0; i < dense.pos.length; i += 3) dense.pos[i + 1] = dense.pos[i + 1]! + 0.15;
    parts.push({ id: 'dome', slot: 'deco', parent: 'body', pieces: [{ mat: { role: 'accent', color: '#ff0000' }, geom: dense }] });
    const out = await runFit(parts, { weaponClass: 'rifle' });
    expect(out.report.issues.some(i => i.code === 'tris')).toBe(true);
    expect(out.report.tris).toBeLessThanOrEqual(TRI_BUDGET_MAX);
    expect(out.report.tris).toBeGreaterThan(1000);
    expect(out.report.ok).toBe(true);
  });
});
