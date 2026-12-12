import { describe, expect, it } from 'vitest';
import { HIT_ZONE_HEAD, MAX_REWIND_MS, presetWeapon, type PoseSample, type ServerMap } from '@oh/shared';
import {
  applyDamage,
  checkMove,
  effectiveRange,
  maxHorizontalStep,
  resolveHitscan,
  rewindTime,
  MIN_REWIND_MS,
  sanitizePlayerName,
  splashTargets,
  stepProjectile,
  teleportMatch,
  validGlbUrl,
  validateFire,
} from '../src/logic.ts';

const map: ServerMap = {
  id: 'm',
  name: 'M',
  spawns: [
    { pos: [0, 0, 0], yaw: 0, team: 'ffa' },
    { pos: [0, 0, -10], yaw: 0, team: 'ffa' },
  ],
  teleports: [{ id: 't', from: { min: [30, 0, 30], max: [31, 2, 31] }, to: { pos: [-30, 0, -30], yaw: 0 } }],
  bounds: { min: [-50, -10, -50], max: [50, 20, 50] },
  killZ: -8,
  occluders: [{ min: [-2, 0, -6], max: [2, 3, -5] }],
  zombieSpawns: [],
  nav: null,
};

const p = (x: number, y: number, z: number) => ({ x, y, z });
const hist = (x: number, z: number, crouch = false): PoseSample[] => [{ t: 1000, x, y: 0, z, crouch }];

describe('movement validation', () => {
  it('accepts walking and sprinting speeds', () => {
    expect(checkMove(map, p(0, 0, 0), p(0.2, 0, 0), 33)).toBe('ok');
    expect(checkMove(map, p(0, 0, 0), p(7.2, 0, 0), 1000)).toBe('ok');
  });

  it('rejects speed hacks', () => {
    expect(checkMove(map, p(0, 0, 0), p(5, 0, 0), 33)).toBe('too_fast');
    expect(checkMove(map, p(0, 0, 0), p(0, 8, 0), 33)).toBe('too_fast');
    expect(maxHorizontalStep(1)).toBeGreaterThan(7.2);
  });

  it('allows falling but not flying', () => {
    expect(checkMove(map, p(0, 5, 0), p(0, 4.2, 0), 33)).toBe('ok');
  });

  it('allows teleports only from a pad to its destination', () => {
    expect(teleportMatch(p(30.5, 0, 30.5), p(-30, 0, -30), map.teleports)?.id).toBe('t');
    expect(checkMove(map, p(30.5, 0, 30.5), p(-30, 0, -30), 33)).toBe('teleport');
    expect(checkMove(map, p(0, 0, 0), p(-30, 0, -30), 33)).toBe('too_fast');
  });

  it('flags leaving the bounds or falling below kill-Z', () => {
    expect(checkMove(map, p(0, 0, 0), p(0, -9, 0), 1000)).toBe('out_of_bounds');
    expect(checkMove(map, p(49.9, 0, 0), p(50.2, 0, 0), 33)).toBe('out_of_bounds');
    expect(checkMove(map, p(0, 0, 0), p(Number.NaN, 0, 0), 33)).toBe('bad');
  });
});

describe('fire validation', () => {
  const w = presetWeapon('pistol');
  const base = { alive: true, inMatch: true, ammo: 5, reloading: false, lastFireMs: 0, nowMs: 10000 };
  const eye = p(0, 1.62, 0);
  it('accepts a legal shot and normalizes the direction', () => {
    const d = p(0, 0, -5);
    expect(validateFire(base, w, eye, eye, d)).toBe('ok');
    expect(d.z).toBeCloseTo(-1);
  });

  it('rejects dead, empty, reloading, spam, far origins and zero directions', () => {
    expect(validateFire({ ...base, alive: false }, w, eye, eye, p(0, 0, -1))).toBe('dead');
    expect(validateFire({ ...base, inMatch: false }, w, eye, eye, p(0, 0, -1))).toBe('no_match');
    expect(validateFire({ ...base, ammo: 0 }, w, eye, eye, p(0, 0, -1))).toBe('empty');
    expect(validateFire({ ...base, reloading: true }, w, eye, eye, p(0, 0, -1))).toBe('reloading');
    expect(validateFire({ ...base, lastFireMs: 9990 }, w, eye, eye, p(0, 0, -1))).toBe('too_soon');
    expect(validateFire(base, w, p(5, 1.62, 0), eye, p(0, 0, -1))).toBe('bad_origin');
    expect(validateFire(base, w, eye, eye, p(0, 0, 0))).toBe('bad_dir');
  });
});

describe('hitscan resolution', () => {
  const w = { ...presetWeapon('pistol'), spreadDeg: 0 };
  const origin = p(0, 1.62, 10);
  it('hits the target in front with head multiplier', () => {
    const hits = resolveHitscan(w, origin, p(0, 0, -1), 100, 1, [{ id: 'b', history: hist(0, 0) }], 1000, []);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.zone).toBe(HIT_ZONE_HEAD);
    expect(hits[0]?.damage).toBeCloseTo(w.damage * w.headMult, 1);
  });

  it('is blocked by occluders and limited by the client clip distance', () => {
    const blocked = resolveHitscan(w, p(0, 1.0, 0), p(0, 0, -1), 100, 1, [{ id: 'b', history: hist(0, -10) }], 1000, map.occluders);
    expect(blocked).toHaveLength(0);
    const clipped = resolveHitscan(w, origin, p(0, 0, -1), 3, 1, [{ id: 'b', history: hist(0, 0) }], 1000, []);
    expect(clipped).toHaveLength(0);
  });

  it('rewinds through pose history for lag compensation', () => {
    const history: PoseSample[] = [
      { t: 900, x: 0, y: 0, z: 0, crouch: false },
      { t: 1000, x: 5, y: 0, z: 0, crouch: false },
    ];
    const now = 1000;
    const atView = resolveHitscan(w, p(0, 1.0, 10), p(0, 0, -1), 100, 1, [{ id: 'b', history }], rewindTime(now, 100), []);
    expect(atView).toHaveLength(1);
    const atNow = resolveHitscan(w, p(0, 1.0, 10), p(0, 0, -1), 100, 1, [{ id: 'b', history }], rewindTime(now, 0), []);
    expect(atNow).toHaveLength(0);
    expect(rewindTime(now, 99999)).toBe(now - MAX_REWIND_MS);
    expect(rewindTime(now, -5)).toBe(now - MIN_REWIND_MS);
  });

  it('aggregates shotgun pellets per victim', () => {
    const sg = presetWeapon('shotgun');
    const hits = resolveHitscan(sg, p(0, 1.0, 3), p(0, 0, -1), 100, 9, [{ id: 'b', history: hist(0, 0) }], 1000, []);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.pellets).toBeGreaterThan(1);
    expect(hits[0]!.damage).toBeLessThanOrEqual(sg.damage * sg.pellets * sg.headMult + 1e-6);
  });

  it('picks the nearest of several targets', () => {
    const hits = resolveHitscan(w, origin, p(0, 0, -1), 100, 1, [{ id: 'far', history: hist(0, -5) }, { id: 'near', history: hist(0, 2) }], 1000, []);
    expect(hits.map(h => h.id)).toEqual(['near']);
    expect(effectiveRange(w, 0)).toBe(w.range);
  });
});

describe('damage and projectiles', () => {
  it('applies damage and reports the killing blow once', () => {
    expect(applyDamage(100, 30)).toEqual({ hp: 70, killed: false });
    expect(applyDamage(20, 30)).toEqual({ hp: 0, killed: true });
    expect(applyDamage(0, 30).killed).toBe(false);
    expect(applyDamage(50, Number.NaN)).toEqual({ hp: 50, killed: false });
  });

  it('moves projectiles, hits players and walls', () => {
    const fly = stepProjectile({ x: 0, y: 1, z: 20, vx: 0, vy: 0, vz: -30 }, 0.033, 'a', [], map);
    expect(fly.kind).toBe('fly');
    const hit = stepProjectile({ x: 0, y: 1, z: 0.5, vx: 0, vy: 0, vz: -30 }, 0.033, 'a', [{ id: 'b', x: 0, y: 0, z: 0, crouch: false }], map);
    expect(hit.kind === 'hit' && hit.victim).toBe('b');
    const wall = stepProjectile({ x: 0, y: 1, z: -4.5, vx: 0, vy: 0, vz: -30 }, 0.033, 'a', [], map);
    expect(wall.kind === 'hit' && wall.victim === null).toBe(true);
    const owner = stepProjectile({ x: 0, y: 1, z: 0.5, vx: 0, vy: 0, vz: -30 }, 0.033, 'a', [{ id: 'a', x: 0, y: 0, z: 0, crouch: false }], map);
    expect(owner.kind).toBe('fly');
  });

  it('computes splash victims', () => {
    const l = presetWeapon('launcher');
    const s = splashTargets(l, p(0, 1, 0), [{ id: 'b', x: 0.5, y: 0, z: 0, crouch: false }, { id: 'c', x: 40, y: 0, z: 0, crouch: false }], null);
    expect(s.map(v => v.id)).toEqual(['b']);
  });
});

describe('input sanitizing', () => {
  it('cleans names and glb urls', () => {
    expect(sanitizePlayerName('  a\u0000b  ', 'x')).toBe('ab');
    expect(sanitizePlayerName('', 'x')).toBe('x');
    expect(validGlbUrl('/api/forge/assets/0123456789abcdef01234567.glb')).toBe(true);
    expect(validGlbUrl('/api/forge/assets/abc123.glb')).toBe(false);
    expect(validGlbUrl('')).toBe(true);
    expect(validGlbUrl('https://evil/x.glb')).toBe(false);
    expect(validGlbUrl('/api/forge/assets/../x.glb')).toBe(false);
  });
});
