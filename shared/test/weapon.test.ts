import { describe, expect, it } from 'vitest';
import { CLASS_SPECS, MAX_SHOT_DAMAGE, WEAPON_CLASSES, clampWeapon, presetWeapon, sustainedDps } from '../src/index.ts';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('clampWeapon', () => {
  it('turns garbage into a legal default rifle', () => {
    const w = clampWeapon('nope');
    expect(w.weaponClass).toBe('rifle');
    expect(w.fireMode).toBe('hitscan');
    expect(w.damage).toBeGreaterThan(0);
  });

  it('clamps absurd stats into class bounds and the DPS budget', () => {
    const w = clampWeapon({ weaponClass: 'smg', damage: 9999, rpm: 99999, magSize: 9999, reloadMs: 1, headMult: 50, name: 'x'.repeat(200) });
    expect(w.damage).toBeLessThanOrEqual(20);
    expect(w.rpm).toBeLessThanOrEqual(1100);
    expect(w.magSize).toBeLessThanOrEqual(60);
    expect(w.headMult).toBeLessThanOrEqual(2.5);
    expect(w.name.length).toBeLessThanOrEqual(32);
    expect(sustainedDps(w)).toBeLessThanOrEqual(CLASS_SPECS.smg.dpsCap + 1e-6);
  });

  it('never allows a body shot above the one-shot cap', () => {
    const w = clampWeapon({ weaponClass: 'shotgun', damage: 14, pellets: 12 });
    expect(w.damage * w.pellets).toBeLessThanOrEqual(MAX_SHOT_DAMAGE);
  });

  it('rejects fire modes the class does not allow', () => {
    expect(clampWeapon({ weaponClass: 'sniper', fireMode: 'projectile' }).fireMode).toBe('hitscan');
    expect(clampWeapon({ weaponClass: 'launcher', fireMode: 'hitscan' }).fireMode).toBe('projectile');
  });

  it('strips control characters from names', () => {
    expect(clampWeapon({ name: 'a\u0000b\u001fc  d' }).name).toBe('abc d');
  });

  it('is idempotent and respects budgets under fuzzing', () => {
    const r = rng(7);
    for (let i = 0; i < 400; i++) {
      const cls = WEAPON_CLASSES[Math.floor(r() * WEAPON_CLASSES.length)];
      const raw = {
        weaponClass: cls,
        fireMode: r() < 0.5 ? 'hitscan' : 'projectile',
        damage: r() * 300 - 20,
        pellets: r() * 20,
        rpm: r() * 3000,
        magSize: r() * 300,
        reloadMs: r() * 9000,
        range: r() * 400,
        headMult: r() * 5,
        spreadDeg: r() * 40,
        projectileSpeed: r() * 300,
        splashRadius: r() * 10,
        moveMult: r() * 2,
      };
      const a = clampWeapon(raw);
      const b = clampWeapon(a);
      expect(b).toEqual(a);
      expect(a.damage * a.pellets).toBeLessThanOrEqual(MAX_SHOT_DAMAGE);
      expect(sustainedDps(a)).toBeLessThanOrEqual(CLASS_SPECS[a.weaponClass].dpsCap + 0.5);
      for (const v of Object.values(a)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('presets survive their own clamp', () => {
    for (const cls of WEAPON_CLASSES) expect(clampWeapon(presetWeapon(cls))).toEqual(presetWeapon(cls));
  });
});

describe('starter weapons', () => {
  it('are clamped, unique and point at weapon GLBs', async () => {
    const { STARTER_WEAPONS, isStarterGlbUrl } = await import('../src/index.ts');
    const keys = new Set<string>();
    for (const s of STARTER_WEAPONS) {
      expect(clampWeapon(s.stats)).toEqual(s.stats);
      expect(isStarterGlbUrl(s.glbUrl)).toBe(true);
      expect(keys.has(s.key)).toBe(false);
      keys.add(s.key);
    }
    expect(STARTER_WEAPONS.length).toBe(5);
    expect(isStarterGlbUrl('/weapons/../x.glb')).toBe(false);
  });
});
