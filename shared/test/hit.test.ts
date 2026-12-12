import { describe, expect, it } from 'vitest';
import {
  HIT_ZONE_BODY,
  HIT_ZONE_HEAD,
  dirToYawPitch,
  falloffMult,
  hitDamage,
  hitPlayer,
  normalize,
  presetWeapon,
  rayAabb,
  rayCapsule,
  raySphere,
  samplePose,
  segmentBlocked,
  splashDamage,
  spreadDirection,
  yawPitchToDir,
  type PoseSample,
} from '../src/index.ts';

const o = (x: number, y: number, z: number) => ({ x, y, z });

describe('ray primitives', () => {
  it('hits a sphere in front and misses behind', () => {
    expect(raySphere(o(0, 0, 0), o(0, 0, -1), 0, 0, -10, 1)).toBeCloseTo(9);
    expect(raySphere(o(0, 0, 0), o(0, 0, 1), 0, 0, -10, 1)).toBe(-1);
  });

  it('hits the side and the caps of a capsule', () => {
    expect(rayCapsule(o(-5, 1, 0), o(1, 0, 0), 0, 0, 0, 0, 2, 0, 0.5)).toBeCloseTo(4.5);
    expect(rayCapsule(o(0, 10, 0), o(0, -1, 0), 0, 0, 0, 0, 2, 0, 0.5)).toBeCloseTo(7.5);
    expect(rayCapsule(o(-5, 5, 0), o(1, 0, 0), 0, 0, 0, 0, 2, 0, 0.5)).toBe(-1);
  });

  it('slab-tests boxes', () => {
    expect(rayAabb(o(0, 0, 0), o(1, 0, 0), [2, -1, -1], [3, 1, 1])).toBeCloseTo(2);
    expect(rayAabb(o(0, 5, 0), o(1, 0, 0), [2, -1, -1], [3, 1, 1])).toBe(-1);
  });
});

describe('hitPlayer', () => {
  it('classifies head and body hits', () => {
    const head = hitPlayer(o(0, 1.6, 10), o(0, 0, -1), 100, 0, 0, 0, false);
    expect(head?.zone).toBe(HIT_ZONE_HEAD);
    const body = hitPlayer(o(0, 1.0, 10), o(0, 0, -1), 100, 0, 0, 0, false);
    expect(body?.zone).toBe(HIT_ZONE_BODY);
    expect(hitPlayer(o(2, 1.0, 10), o(0, 0, -1), 100, 0, 0, 0, false)).toBeNull();
  });

  it('respects max distance and crouching', () => {
    expect(hitPlayer(o(0, 1.0, 10), o(0, 0, -1), 5, 0, 0, 0, false)).toBeNull();
    expect(hitPlayer(o(0, 1.6, 10), o(0, 0, -1), 100, 0, 0, 0, true)).toBeNull();
  });
});

describe('damage', () => {
  const w = presetWeapon('rifle');
  it('falls off linearly between start and range', () => {
    expect(falloffMult(w, 0)).toBe(1);
    expect(falloffMult(w, w.range + 10)).toBeCloseTo(w.falloffMin);
    const mid = (w.falloffStart + w.range) / 2;
    expect(falloffMult(w, mid)).toBeCloseTo((1 + w.falloffMin) / 2);
  });

  it('multiplies headshots', () => {
    expect(hitDamage(w, 1, HIT_ZONE_HEAD)).toBeCloseTo(w.damage * w.headMult, 1);
    expect(hitDamage(w, 1, HIT_ZONE_BODY)).toBeCloseTo(w.damage, 1);
  });

  it('splash fades with distance', () => {
    const l = presetWeapon('launcher');
    expect(splashDamage(l, 0)).toBeCloseTo(l.damage, 1);
    expect(splashDamage(l, l.splashRadius)).toBe(0);
  });
});

describe('occluders', () => {
  const wall = [{ min: [4, 0, -5] as const, max: [5, 3, 5] as const }];
  it('blocks lines through walls, not past them', () => {
    expect(segmentBlocked(o(0, 1, 0), o(1, 0, 0), 10, wall, 0.1)).toBe(true);
    expect(segmentBlocked(o(0, 1, 0), o(1, 0, 0), 3, wall, 0.1)).toBe(false);
    expect(segmentBlocked(o(0, 1, 0), o(-1, 0, 0), 10, wall, 0.1)).toBe(false);
  });
});

describe('pose history', () => {
  const h: PoseSample[] = [
    { t: 0, x: 0, y: 0, z: 0, crouch: false },
    { t: 100, x: 10, y: 0, z: 0, crouch: false },
    { t: 200, x: 10, y: 0, z: 10, crouch: true },
  ];
  it('interpolates and clamps', () => {
    const out: PoseSample = { t: 0, x: 0, y: 0, z: 0, crouch: false };
    samplePose(h, 50, out);
    expect(out.x).toBeCloseTo(5);
    samplePose(h, 500, out);
    expect(out.z).toBe(10);
    expect(out.crouch).toBe(true);
    samplePose(h, -5, out);
    expect(out.x).toBe(0);
  });
});

describe('directions', () => {
  it('round-trips yaw and pitch', () => {
    const d = yawPitchToDir(0.7, -0.3, o(0, 0, 0));
    const r = dirToYawPitch(d);
    expect(r.yaw).toBeCloseTo(0.7);
    expect(r.pitch).toBeCloseTo(-0.3);
  });

  it('spreads deterministically within the cone', () => {
    const base = o(0, 0, -1);
    const a = spreadDirection(base, 5, 3, 1, o(0, 0, 0));
    const b = spreadDirection(base, 5, 3, 1, o(0, 0, 0));
    expect(a).toEqual(b);
    const cos = a.x * base.x + a.y * base.y + a.z * base.z;
    expect(cos).toBeGreaterThan(Math.cos((5.01 * Math.PI) / 180));
    const n = o(3, 4, 0);
    expect(normalize(n)).toBe(true);
    expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1);
  });
});
