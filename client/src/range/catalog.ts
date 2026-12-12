import { PRESET_IDS, STARTER_WEAPONS, WEAPON_CLASSES, clampWeapon, presetWeapon, type StarterIndex, type WeaponStats } from '@oh/shared';
import { ownedForged } from './owned.ts';

export type RangeSource = 'preset' | 'starter' | 'forge' | 'owned';

export interface RangeWeapon {
  key: string;
  name: string;
  source: RangeSource;
  stats: WeaponStats;
  glbUrl: string | null;
  muzzle: [number, number, number] | null;
}

export function builtinWeapons(): RangeWeapon[] {
  const out: RangeWeapon[] = [];
  const order = [...PRESET_IDS, ...WEAPON_CLASSES.filter(c => !(PRESET_IDS as readonly string[]).includes(c))];
  for (const cls of order) {
    const stats = presetWeapon(cls);
    out.push({ key: `preset:${cls}`, name: stats.name, source: 'preset', stats, glbUrl: null, muzzle: null });
  }
  for (const s of STARTER_WEAPONS) out.push({ key: `starter:${s.key}`, name: s.stats.name, source: 'starter', stats: s.stats, glbUrl: s.glbUrl, muzzle: s.muzzle });
  return out;
}

export function ownedWeapons(forgeBase: string): RangeWeapon[] {
  return ownedForged().map((o, i) => ({ key: `owned:${i}:${o.glbUrl}`, name: o.name, source: 'owned' as const, stats: o.stats, glbUrl: o.glbUrl.startsWith('/api/') ? `${forgeBase}${o.glbUrl}` : o.glbUrl, muzzle: o.muzzle }));
}

export async function forgeLibrary(forgeBase: string, signal?: AbortSignal): Promise<RangeWeapon[]> {
  try {
    const health = await fetch(`${forgeBase}/api/forge/health`, signal ? { signal } : {});
    if (!health.ok) return [];
    const r = await fetch(`${forgeBase}/api/forge/starter`, signal ? { signal } : {});
    if (!r.ok) return [];
    const idx = (await r.json()) as StarterIndex;
    const out: RangeWeapon[] = [];
    for (const a of idx.weapons ?? []) {
      if (!a.stats || typeof a.slug !== 'string') continue;
      const stats = clampWeapon(a.stats);
      out.push({ key: `forge:${a.slug}`, name: stats.name, source: 'forge', stats, glbUrl: `${forgeBase}${a.glbUrl}`, muzzle: a.attach ? a.attach.muzzle : null });
    }
    return out;
  } catch {
    return [];
  }
}
