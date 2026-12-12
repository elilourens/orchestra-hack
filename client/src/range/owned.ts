import { clampWeapon, type WeaponStats } from '@oh/shared';

const KEY = 'oh-range-owned';
const MAX_OWNED = 40;

export interface OwnedForged {
  name: string;
  stats: WeaponStats;
  glbUrl: string;
  muzzle: [number, number, number] | null;
}

function read(): OwnedForged[] {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(arr)) return [];
    const out: OwnedForged[] = [];
    for (const v of arr) {
      if (!v || typeof v !== 'object') continue;
      const o = v as Record<string, unknown>;
      if (typeof o.glbUrl !== 'string' || !o.stats) continue;
      const stats = clampWeapon(o.stats);
      const m = Array.isArray(o.muzzle) && o.muzzle.length === 3 && o.muzzle.every(x => typeof x === 'number') ? (o.muzzle as [number, number, number]) : null;
      out.push({ name: stats.name, stats, glbUrl: o.glbUrl, muzzle: m });
    }
    return out;
  } catch {
    return [];
  }
}

export function ownedForged(): OwnedForged[] {
  return read();
}

export function rememberForgedWeapon(stats: WeaponStats, glbUrl: string, muzzle: [number, number, number] | null = null): void {
  if (!glbUrl) return;
  try {
    const list = read().filter(w => w.glbUrl !== glbUrl);
    list.unshift({ name: stats.name, stats: clampWeapon(stats), glbUrl, muzzle });
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_OWNED)));
  } catch {
    return;
  }
}
