import { describe, expect, it } from 'vitest';
import {
  ARCHETYPES,
  BALANCE_TABLE,
  MAX_HP,
  STARTER_RAW,
  STARTER_WEAPONS,
  TTK_FLOOR,
  WEAPON_CLASSES,
  archetypeOf,
  clampWeapon,
  effectiveSpreadDeg,
  envelopeIssues,
  exactShotDamage,
  expectedShotDamage,
  newRecoil,
  recoilKick,
  recoilRecover,
  shotsToKill,
  sustainedDpsAt,
  timeForShots,
  ttkAt,
  weaponHandling,
  weaponMetrics,
  zoneSplit,
  type WeaponStats,
} from '../src/index.ts';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const NAMES = ['Rusty Thing', 'Plasma Minigun', 'Bone Crossbow', 'Ice Staff', 'Gatling Pea', 'Harpoon Gun', 'Ray Orb', 'Hand Cannon', 'Laser Rifle', 'Spear Thrower'];

function randomRaw(r: () => number): Record<string, unknown> {
  return {
    name: NAMES[Math.floor(r() * NAMES.length)],
    weaponClass: WEAPON_CLASSES[Math.floor(r() * WEAPON_CLASSES.length)],
    fireMode: r() < 0.5 ? 'hitscan' : 'projectile',
    auto: r() < 0.5,
    damage: r() * 160 - 5,
    pellets: r() * 14,
    rpm: r() * 1500,
    magSize: r() * 150,
    reloadMs: r() * 5000,
    range: r() * 260,
    falloffStart: r() * 220,
    falloffMin: r() * 1.2,
    headMult: r() * 3,
    spreadDeg: r() * 14,
    projectileSpeed: r() * 160,
    splashRadius: r() * 6,
    moveMult: 0.6 + r() * 0.7,
  };
}

function referenceWeapon(a: (typeof ARCHETYPES)[number]): WeaponStats {
  const row = BALANCE_TABLE[a];
  const cls = row.classes[0]!;
  const name = row.keywords.length ? `Ref ${row.keywords[0]}` : `Ref ${row.label}`;
  return { name, weaponClass: cls, ...row.reference };
}

describe('derived metrics', () => {
  const sniper: WeaponStats = { ...referenceWeapon('sniper'), spreadDeg: 0 };

  it('counts shots to kill with a float tolerance', () => {
    expect(shotsToKill(25, 100)).toBe(4);
    expect(shotsToKill(24.9, 100)).toBe(5);
    expect(shotsToKill(100, 100)).toBe(1);
    expect(shotsToKill(0, 100)).toBe(Infinity);
  });

  it('adds reload gaps when a kill needs more than one magazine', () => {
    const w = { rpm: 600, magSize: 3, reloadMs: 2000 };
    expect(timeForShots(w, 1)).toBe(0);
    expect(timeForShots(w, 3)).toBeCloseTo(0.2, 9);
    expect(timeForShots(w, 4)).toBeCloseTo(0.2 + 2, 9);
    expect(timeForShots(w, 7)).toBeCloseTo(0.4 + 4, 9);
  });

  it('puts every pellet on the body with zero spread at short range', () => {
    const s = zoneSplit(0, 10, 'body', 100);
    expect(s.body).toBe(1);
    expect(s.head + s.miss).toBe(0);
    expect(zoneSplit(0, 10, 'head', 100).head).toBe(1);
    expect(zoneSplit(0, 40, 'body', 30).miss).toBe(1);
  });

  it('loses pellets with wider spread and longer range', () => {
    expect(zoneSplit(6, 5, 'body', 100).miss).toBeLessThan(zoneSplit(6, 15, 'body', 100).miss);
    expect(zoneSplit(2, 25, 'body', 100).miss).toBeLessThan(zoneSplit(6, 25, 'body', 100).miss);
  });

  it('computes sniper TTK, headshots and DPS from the stats', () => {
    expect(expectedShotDamage(sniper, 10)).toBeCloseTo(85, 6);
    expect(exactShotDamage(sniper, 10, 'head')).toBeCloseTo(85 * 2.5, 6);
    expect(ttkAt(sniper, 10)).toBeCloseTo(60 / 42, 6);
    expect(ttkAt(sniper, 10, MAX_HP, 'head')).toBe(0);
    const interval = 60 / 42;
    expect(sustainedDpsAt(sniper, 10)).toBeCloseTo((85 * 5) / (4 * interval + 3), 6);
    const m = weaponMetrics(sniper);
    expect(m.archetype).toBe('sniper');
    expect(m.oneShotBody).toBe(false);
    expect(m.oneShotHead).toBe(true);
    const at10 = m.ranges.find(r => r.dist === 10)!;
    expect(at10.shotsToKill).toBe(2);
    expect(at10.zombies.wave1).toBe(0);
    expect(at10.zombies.wave10).toBeCloseTo(interval, 6);
    expect(at10.zombies.wave20).toBeCloseTo(3 * interval, 6);
  });

  it('adds projectile flight time and never gets faster with range', () => {
    const l = referenceWeapon('launcher');
    expect(ttkAt(l, 25) - ttkAt(l, 10)).toBeCloseTo(15 / l.projectileSpeed, 6);
    for (const a of ARCHETYPES) {
      const w = referenceWeapon(a);
      let prev = 0;
      for (const d of [5, 10, 25, 50]) {
        const t = ttkAt(w, d);
        expect(t).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = t;
      }
    }
  });
});

describe('archetypes and envelope', () => {
  it('derives archetypes from class and name', () => {
    expect(archetypeOf({ name: 'Plasma Minigun', weaponClass: 'smg', fireMode: 'hitscan' })).toBe('heavy');
    expect(archetypeOf({ name: 'Frost Wyvern Crossbow', weaponClass: 'sniper', fireMode: 'hitscan' })).toBe('crossbow');
    expect(archetypeOf({ name: 'Glacier Ice Staff', weaponClass: 'launcher', fireMode: 'projectile' })).toBe('energy');
    expect(archetypeOf({ name: 'Plasma Rifle', weaponClass: 'rifle', fireMode: 'hitscan' })).toBe('rifle');
    expect(archetypeOf({ name: 'Rainbow Pistol', weaponClass: 'pistol', fireMode: 'hitscan' })).toBe('pistol');
    expect(archetypeOf({ name: 'Bolt Action', weaponClass: 'sniper', fireMode: 'hitscan' })).toBe('sniper');
  });

  it('keeps every reference row inside its own envelope and as a clamp fixed point', () => {
    for (const a of ARCHETYPES) {
      const w = referenceWeapon(a);
      expect(archetypeOf(w)).toBe(a);
      expect(envelopeIssues(w)).toEqual([]);
      expect(clampWeapon(w)).toEqual(w);
      const env = BALANCE_TABLE[a].envelope;
      expect(env.ttkMax / env.ttkMin).toBeGreaterThanOrEqual(2);
    }
  });

  it('flags over- and under-powered weapons', () => {
    const op: WeaponStats = { ...referenceWeapon('rifle'), damage: 40, rpm: 800 };
    expect(envelopeIssues(op).map(i => i.code)).toContain('too-fast');
    const weak: WeaponStats = { ...referenceWeapon('rifle'), damage: 14, rpm: 180 };
    expect(envelopeIssues(weak).map(i => i.code)).toContain('too-slow');
    const oneShot: WeaponStats = { ...referenceWeapon('pistol'), damage: 45, headMult: 2.5 };
    expect(envelopeIssues(oneShot).map(i => i.code)).toContain('one-shot-head');
  });
});

describe('clampWeapon envelope', () => {
  it('is idempotent and lands inside the envelope for randomized forge output', () => {
    const r = rng(20251);
    for (let i = 0; i < 1500; i++) {
      const a = clampWeapon(randomRaw(r));
      expect(clampWeapon(a)).toEqual(a);
      expect(envelopeIssues(a)).toEqual([]);
      expect(a.damage * a.pellets).toBeLessThan(MAX_HP);
      if (!BALANCE_TABLE[archetypeOf(a)].envelope.headOneShot) expect(a.damage * a.pellets * a.headMult).toBeLessThan(MAX_HP);
      for (const d of [5, 10, 25, 50]) expect(ttkAt(a, d)).toBeGreaterThanOrEqual(TTK_FLOOR);
    }
  });

  it('trades fire rate against damage instead of flattening to the defaults', () => {
    const raw = { name: 'Brick Pistol', weaponClass: 'pistol', damage: 45, rpm: 420, magSize: 12, reloadMs: 1200, headMult: 2 };
    const w = clampWeapon(raw);
    expect(envelopeIssues(w)).toEqual([]);
    expect(w.damage).toBeGreaterThan(BALANCE_TABLE.pistol.reference.damage);
    expect(w.rpm).toBeLessThan(420);
    expect(w.magSize).toBe(12);
    const fast = clampWeapon({ ...raw, name: 'Buzz Pistol', damage: 14, rpm: 420 });
    expect(fast.rpm).toBeGreaterThan(w.rpm);
    expect(fast.damage).toBeLessThan(w.damage);
  });

  it('buffs a useless weapon into the envelope', () => {
    const w = clampWeapon({ name: 'Wet Noodle', weaponClass: 'rifle', damage: 14, rpm: 180, range: 70, falloffStart: 2, falloffMin: 0.25, spreadDeg: 3 });
    expect(envelopeIssues(w)).toEqual([]);
  });

  it('changes the starter weapons only minimally and reports the deltas', () => {
    const report: string[] = [];
    for (const s of STARTER_RAW) {
      const clamped = STARTER_WEAPONS.find(x => x.key === s.key)!.stats;
      const deltas: string[] = [];
      for (const [k, v] of Object.entries(s.raw)) {
        const out = (clamped as unknown as Record<string, unknown>)[k];
        if (typeof v === 'number' && typeof out === 'number' && Math.abs(out - v) > 1e-9) {
          deltas.push(`${k} ${v}->${out}`);
          expect(Math.abs(out - v) / Math.max(1e-6, Math.abs(v))).toBeLessThanOrEqual(0.4);
        }
      }
      report.push(`${s.key}: ${deltas.length ? deltas.join(', ') : 'unchanged'}`);
      expect(envelopeIssues(clamped)).toEqual([]);
    }
    console.log(`starter deltas\n${report.join('\n')}`);
  });
});

describe('handling', () => {
  it('orders spread by stance and scales recoil with shot damage', () => {
    for (const a of ARCHETYPES) {
      const h = weaponHandling(referenceWeapon(a));
      const hip = effectiveSpreadDeg(h, { sprint: false, crouch: false, airborne: false });
      expect(effectiveSpreadDeg(h, { sprint: false, crouch: true, airborne: false })).toBeLessThanOrEqual(hip);
      expect(effectiveSpreadDeg(h, { sprint: true, crouch: false, airborne: false })).toBeGreaterThan(hip);
      expect(effectiveSpreadDeg(h, { sprint: false, crouch: false, airborne: true })).toBeGreaterThan(hip);
    }
    const light = weaponHandling({ ...referenceWeapon('pistol'), damage: 14 });
    const heavy = weaponHandling({ ...referenceWeapon('pistol'), damage: 45 });
    expect(heavy.recoilPitch).toBeGreaterThan(light.recoilPitch);
  });

  it('kicks deterministically and recovers back to zero', () => {
    const h = weaponHandling(referenceWeapon('rifle'));
    const a = newRecoil();
    const b = newRecoil();
    for (let i = 1; i <= 5; i++) {
      recoilKick(a, h, i, false);
      recoilKick(b, h, i, false);
    }
    expect(a).toEqual(b);
    expect(a.pitch).toBeCloseTo((5 * h.recoilPitch * Math.PI) / 180, 9);
    let back = 0;
    for (let i = 0; i < 240; i++) back += recoilRecover(a, h, 1 / 60).pitch;
    expect(a.pitch).toBeCloseTo(0, 9);
    expect(back).toBeCloseTo(-(5 * h.recoilPitch * Math.PI) / 180, 9);
  });
});
