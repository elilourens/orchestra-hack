import { describe, expect, it } from 'vitest';
import { EYE_STAND, HIT_ZONE_BODY, HIT_ZONE_HEAD, PRESET_IDS, aimDirection, clampWeapon, expectedShotDamage, hitDamage, presetWeapon, type V3 } from '@oh/shared';
import { spawnProjectiles, stepProjectile, traceHitscan, type TargetPose } from '../src/range/ballistics.ts';
import { menuHref, rangeHref } from '../src/range/link.ts';

const eye: V3 = { x: 0, y: EYE_STAND, z: 0 };
const noWall = () => -1;
const target = (dist: number): TargetPose => ({ id: 't', x: 0, y: 0, z: -dist, crouch: false });

describe('range ballistics', () => {
  it('matches the shared hit damage for a precise body and head shot', () => {
    const w = { ...presetWeapon('sniper'), spreadDeg: 0 };
    const body = traceHitscan(w, eye, aimDirection(10, 'body', { x: 0, y: 0, z: 0 }), 0, 1, [target(10)], noWall);
    expect(body.hits).toHaveLength(1);
    expect(body.hits[0]!.zone).toBe(HIT_ZONE_BODY);
    expect(body.hits[0]!.damage).toBeCloseTo(hitDamage(w, body.hits[0]!.dist, HIT_ZONE_BODY), 6);
    const head = traceHitscan(w, eye, aimDirection(10, 'head', { x: 0, y: 0, z: 0 }), 0, 2, [target(10)], noWall);
    expect(head.hits[0]!.zone).toBe(HIT_ZONE_HEAD);
    expect(head.hits[0]!.damage).toBeCloseTo(w.damage * w.headMult, 6);
  });

  it('stops at walls and beyond the weapon range', () => {
    const w = presetWeapon('rifle');
    const dir = aimDirection(10, 'body', { x: 0, y: 0, z: 0 });
    expect(traceHitscan(w, eye, dir, 0, 1, [target(10)], () => 4).hits).toHaveLength(0);
    const pistol = presetWeapon('pistol');
    expect(traceHitscan(pistol, eye, aimDirection(pistol.range + 5, 'body', { x: 0, y: 0, z: 0 }), 0, 1, [target(pistol.range + 5)], noWall).hits).toHaveLength(0);
  });

  it('averages to the predicted expected damage for spread weapons', () => {
    for (const cls of ['shotgun', 'smg'] as const) {
      const w = presetWeapon(cls);
      const dist = cls === 'shotgun' ? 5 : 10;
      const dir = aimDirection(dist, 'body', { x: 0, y: 0, z: 0 });
      let sum = 0;
      const n = 400;
      for (let s = 1; s <= n; s++) sum += traceHitscan(w, eye, dir, w.spreadDeg, s, [target(dist)], noWall).hits.reduce((a, h) => a + h.damage, 0);
      const predicted = expectedShotDamage(w, dist);
      expect(Math.abs(sum / n - predicted) / predicted).toBeLessThan(0.12);
    }
  });

  it('flies projectiles, applies falloff by travel and splashes neighbours', () => {
    const w = clampWeapon({ ...presetWeapon('launcher') });
    let id = 1;
    const [p] = spawnProjectiles(w, 'k', eye, aimDirection(10, 'body', { x: 0, y: 0, z: 0 }), 0, 1, () => id++);
    const targets = [target(10), { id: 'n', x: 1.2, y: 0, z: -10, crouch: false }];
    let impact = null;
    for (let i = 0; i < 200 && !impact; i++) impact = stepProjectile(p!, 1 / 60, targets, noWall);
    expect(impact).not.toBeNull();
    const direct = impact!.hits.find(h => h.targetId === 't')!;
    expect(direct.splash).toBe(false);
    expect(direct.damage).toBeCloseTo(hitDamage(w, direct.dist, direct.zone), 6);
    const splash = impact!.hits.find(h => h.targetId === 'n')!;
    expect(splash.splash).toBe(true);
    expect(splash.damage).toBeGreaterThan(0);
    expect(splash.damage).toBeLessThan(w.damage);
  });
});

describe('range links', () => {
  it('keeps query parameters and remembers where to go back to', () => {
    const href = rangeHref('?range=1&stdb=ws://h:1&db=x&map=corgi-cafe', '/play.html');
    expect(href.startsWith('/range.html?')).toBe(true);
    const q = new URLSearchParams(href.split('?')[1]);
    expect(q.get('range')).toBeNull();
    expect(q.get('map')).toBeNull();
    expect(q.get('stdb')).toBe('ws://h:1');
    expect(q.get('from')).toBe('/play.html');
    expect(menuHref(`?${q.toString()}`)).toBe('/play.html?stdb=ws%3A%2F%2Fh%3A1&db=x');
    expect(menuHref('?from=https://evil.example/')).toBe('/play.html');
    expect(PRESET_IDS.length).toBeGreaterThan(0);
  });
});
