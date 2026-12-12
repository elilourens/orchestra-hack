import { describe, expect, it } from 'vitest';
import { CLASS_SPECS, presetWeapon, WEAPON_CLASSES } from '@oh/shared';
import { DPS_TRACK, shotsToKill, statRows, TTK_TRACK, ttkBand, ttkMs } from '../src/ui/screens/forgeStats.ts';

describe('forge stats', () => {
  it('counts shots to kill a 100 HP target', () => {
    expect(shotsToKill({ damage: 25, pellets: 1 })).toBe(4);
    expect(shotsToKill({ damage: 34, pellets: 1 })).toBe(3);
    expect(shotsToKill({ damage: 11, pellets: 8 })).toBe(2);
    expect(shotsToKill({ damage: 95, pellets: 1 }, 100)).toBe(2);
  });

  it('computes time to kill from fire rate and reloads', () => {
    expect(ttkMs({ damage: 25, pellets: 1, rpm: 300, magSize: 12, reloadMs: 1200 })).toBe(600);
    expect(ttkMs({ damage: 25, pellets: 1, rpm: 600, magSize: 2, reloadMs: 1000 })).toBe(300 + 1000);
    expect(ttkMs({ damage: 100, pellets: 1, rpm: 60, magSize: 1, reloadMs: 3000 })).toBe(0);
  });

  it('builds eight rows inside their tracks for every preset class', () => {
    for (const cls of WEAPON_CLASSES) {
      const rows = statRows(presetWeapon(cls));
      expect(rows.map(r => r.key)).toEqual(['ttk', 'dps', 'damage', 'rpm', 'range', 'recoil', 'ammo', 'reload']);
      for (const r of rows) {
        expect(r.lo).toBeLessThanOrEqual(r.bandLo);
        expect(r.bandLo).toBeLessThanOrEqual(r.bandHi);
        expect(r.bandHi).toBeLessThanOrEqual(r.hi);
        expect(r.display.length).toBeGreaterThan(0);
      }
      expect(rows.every(r => r.tone === 'neutral')).toBe(true);
    }
  });

  it('marks better and worse stats against the class default', () => {
    const base = presetWeapon('rifle');
    const rows = statRows({ ...base, rpm: base.rpm + 100, spreadDeg: base.spreadDeg + 1 });
    expect(rows.find(r => r.key === 'rpm')!.tone).toBe('good');
    expect(rows.find(r => r.key === 'recoil')!.tone).toBe('bad');
  });

  it('keeps TTK and DPS bands within the shared tracks', () => {
    for (const cls of WEAPON_CLASSES) {
      const [a, b] = ttkBand(cls);
      expect(a).toBeGreaterThanOrEqual(TTK_TRACK[0]);
      expect(b).toBeLessThanOrEqual(TTK_TRACK[1]);
      expect(CLASS_SPECS[cls].dpsCap).toBeLessThanOrEqual(DPS_TRACK[1]);
    }
  });
});
