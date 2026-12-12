import { CLASS_SPECS, GLOBAL_BOUNDS, MAX_HP, MAX_SHOT_DAMAGE, WEAPON_CLASSES, presetWeapon, sustainedDps, type NumericStat, type WeaponClass, type WeaponStats } from '@oh/shared';

export type StatKey = 'ttk' | 'dps' | 'damage' | 'rpm' | 'range' | 'recoil' | 'ammo' | 'reload';

export interface StatRow {
  key: StatKey;
  label: string;
  value: number;
  display: string;
  lo: number;
  hi: number;
  bandLo: number;
  bandHi: number;
  avg: number;
  tone: 'good' | 'bad' | 'neutral';
  lowerIsBetter: boolean;
}

export const TTK_TRACK: readonly [number, number] = [0, 4000];
export const DPS_TRACK: readonly [number, number] = [0, Math.max(...WEAPON_CLASSES.map(c => CLASS_SPECS[c].dpsCap))];

type Core = Pick<WeaponStats, 'damage' | 'pellets' | 'rpm' | 'magSize' | 'reloadMs'>;

export function shotsToKill(w: Pick<WeaponStats, 'damage' | 'pellets'>, hp = MAX_HP): number {
  const perShot = Math.max(0.0001, w.damage * w.pellets);
  return Math.max(1, Math.ceil(hp / perShot - 1e-9));
}

export function ttkMs(w: Core, hp = MAX_HP): number {
  const shots = shotsToKill(w, hp);
  const interval = 60000 / Math.max(1, w.rpm);
  const reloads = Math.floor((shots - 1) / Math.max(1, w.magSize));
  return Math.round((shots - 1) * interval + reloads * w.reloadMs);
}

function classRange(cls: WeaponClass, key: NumericStat): readonly [number, number] {
  const g = GLOBAL_BOUNDS[key];
  const c = CLASS_SPECS[cls].bounds[key];
  if (!c) return g;
  return [Math.max(g[0], c[0]), Math.min(g[1], c[1])];
}

function extremes(cls: WeaponClass): { best: Core; worst: Core } {
  const d = classRange(cls, 'damage');
  const p = classRange(cls, 'pellets');
  const r = classRange(cls, 'rpm');
  const m = classRange(cls, 'magSize');
  const re = classRange(cls, 'reloadMs');
  const bestDamage = Math.min(d[1], MAX_SHOT_DAMAGE / p[1]);
  return {
    best: { damage: bestDamage, pellets: p[1], rpm: r[1], magSize: m[1], reloadMs: re[0] },
    worst: { damage: d[0], pellets: p[0], rpm: r[0], magSize: m[0], reloadMs: re[1] },
  };
}

export function ttkBand(cls: WeaponClass): [number, number] {
  const { best, worst } = extremes(cls);
  const a = Math.max(TTK_TRACK[0], ttkMs(best));
  const b = Math.min(TTK_TRACK[1], ttkMs(worst));
  return [Math.min(a, b), Math.max(a, b)];
}

export function dpsBand(cls: WeaponClass): [number, number] {
  const { worst } = extremes(cls);
  const cap = CLASS_SPECS[cls].dpsCap;
  return [Math.min(cap, sustainedDps(worst)), cap];
}

function toneOf(value: number, avg: number, lowerIsBetter: boolean): StatRow['tone'] {
  if (avg === 0 && value === 0) return 'neutral';
  const ratio = avg === 0 ? (value > 0 ? 2 : 1) : value / avg;
  if (Math.abs(ratio - 1) < 0.02) return 'neutral';
  const higher = ratio > 1;
  return higher !== lowerIsBetter ? 'good' : 'bad';
}

function fmt(n: number, digits = 0): string {
  return n.toFixed(digits).replace(/\.0+$/, '');
}

export function statRows(w: WeaponStats): StatRow[] {
  const cls = w.weaponClass;
  const d = presetWeapon(cls);
  const rows: StatRow[] = [];
  const push = (key: StatKey, label: string, value: number, display: string, track: readonly [number, number], band: readonly [number, number], avg: number, lowerIsBetter: boolean) => {
    rows.push({ key, label, value, display, lo: track[0], hi: track[1], bandLo: band[0], bandHi: band[1], avg, tone: toneOf(value, avg, lowerIsBetter), lowerIsBetter });
  };
  const ttk = ttkMs(w);
  push('ttk', 'Time to kill', ttk, `${fmt(ttk)} ms`, TTK_TRACK, ttkBand(cls), ttkMs(d), true);
  const dps = sustainedDps(w);
  push('dps', 'DPS', dps, fmt(dps, 1), DPS_TRACK, dpsBand(cls), sustainedDps(d), false);
  const dmg = w.damage * w.pellets;
  const dr = classRange(cls, 'damage');
  const pr = classRange(cls, 'pellets');
  push('damage', 'Damage', dmg, w.pellets > 1 ? `${fmt(w.damage, 1)}×${w.pellets}` : fmt(dmg, 1), [0, MAX_SHOT_DAMAGE], [Math.min(MAX_SHOT_DAMAGE, dr[0] * pr[0]), Math.min(MAX_SHOT_DAMAGE, dr[1] * pr[1])], d.damage * d.pellets, false);
  push('rpm', 'Fire rate', w.rpm, `${fmt(w.rpm)} rpm`, GLOBAL_BOUNDS.rpm, classRange(cls, 'rpm'), d.rpm, false);
  push('range', 'Range', w.range, `${fmt(w.range)} m`, GLOBAL_BOUNDS.range, classRange(cls, 'range'), d.range, false);
  push('recoil', 'Recoil', w.spreadDeg, `${fmt(w.spreadDeg, 2)}°`, GLOBAL_BOUNDS.spreadDeg, classRange(cls, 'spreadDeg'), d.spreadDeg, true);
  push('ammo', 'Ammo', w.magSize, String(w.magSize), GLOBAL_BOUNDS.magSize, classRange(cls, 'magSize'), d.magSize, false);
  const re = classRange(cls, 'reloadMs');
  push('reload', 'Reload', w.reloadMs / 1000, `${fmt(w.reloadMs / 1000, 1)} s`, [GLOBAL_BOUNDS.reloadMs[0] / 1000, GLOBAL_BOUNDS.reloadMs[1] / 1000], [re[0] / 1000, re[1] / 1000], d.reloadMs / 1000, true);
  return rows;
}

export const CLASS_LABELS: Record<WeaponClass, string> = {
  pistol: 'Pistol',
  smg: 'SMG',
  rifle: 'Rifle',
  shotgun: 'Shotgun',
  sniper: 'Sniper',
  launcher: 'Launcher',
};
