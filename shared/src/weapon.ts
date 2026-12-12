import { BALANCE_TABLE, archetypeOf, type Archetype } from './balance/table.ts';
import { fitEnvelope } from './balance/fit.ts';

export const WEAPON_CLASSES = ['pistol', 'smg', 'rifle', 'shotgun', 'sniper', 'launcher'] as const;
export type WeaponClass = (typeof WEAPON_CLASSES)[number];
export const FIRE_MODES = ['hitscan', 'projectile'] as const;
export type FireMode = (typeof FIRE_MODES)[number];

export interface WeaponStats {
  name: string;
  weaponClass: WeaponClass;
  fireMode: FireMode;
  auto: boolean;
  damage: number;
  pellets: number;
  headMult: number;
  rpm: number;
  magSize: number;
  reloadMs: number;
  range: number;
  falloffStart: number;
  falloffMin: number;
  spreadDeg: number;
  projectileSpeed: number;
  splashRadius: number;
  moveMult: number;
}

export type NumericStat = Exclude<keyof WeaponStats, 'name' | 'weaponClass' | 'fireMode' | 'auto'>;
export type Range = readonly [number, number];
export type StatBounds = Record<NumericStat, Range>;

export const MAX_SHOT_DAMAGE = 95;
export const MAX_NAME = 32;

export const GLOBAL_BOUNDS: StatBounds = {
  damage: [4, 95],
  pellets: [1, 12],
  headMult: [1, 2.5],
  rpm: [30, 1100],
  magSize: [1, 120],
  reloadMs: [600, 4000],
  range: [8, 220],
  falloffStart: [2, 200],
  falloffMin: [0.25, 1],
  spreadDeg: [0, 12],
  projectileSpeed: [0, 140],
  splashRadius: [0, 5],
  moveMult: [0.8, 1.15],
};

interface ClassSpec {
  defaults: WeaponStats;
  bounds: Partial<StatBounds>;
  modes: readonly FireMode[];
}

function spec(defaults: Omit<WeaponStats, 'name'>, bounds: Partial<StatBounds>, modes: readonly FireMode[]): ClassSpec {
  return { defaults: { name: defaults.weaponClass, ...defaults }, bounds, modes };
}

export const CLASS_SPECS: Record<WeaponClass, ClassSpec> = {
  pistol: spec(
    { weaponClass: 'pistol', fireMode: 'hitscan', auto: false, damage: 25, pellets: 1, headMult: 2, rpm: 300, magSize: 12, reloadMs: 1200, range: 60, falloffStart: 20, falloffMin: 0.6, spreadDeg: 0.8, projectileSpeed: 0, splashRadius: 0, moveMult: 1.1 },
    { damage: [12, 45], pellets: [1, 2], rpm: [120, 420], magSize: [6, 20], reloadMs: [800, 2000], range: [30, 80], spreadDeg: [0.2, 3], moveMult: [1, 1.15] },
    ['hitscan', 'projectile'],
  ),
  smg: spec(
    { weaponClass: 'smg', fireMode: 'hitscan', auto: true, damage: 14, pellets: 1, headMult: 1.5, rpm: 750, magSize: 30, reloadMs: 1800, range: 45, falloffStart: 12, falloffMin: 0.5, spreadDeg: 2.2, projectileSpeed: 0, splashRadius: 0, moveMult: 1.08 },
    { damage: [8, 20], pellets: [1, 1], rpm: [500, 1100], magSize: [20, 60], reloadMs: [1200, 2600], range: [25, 60], spreadDeg: [1, 5], moveMult: [1, 1.12] },
    ['hitscan'],
  ),
  rifle: spec(
    { weaponClass: 'rifle', fireMode: 'hitscan', auto: true, damage: 22, pellets: 1, headMult: 1.8, rpm: 600, magSize: 30, reloadMs: 2100, range: 120, falloffStart: 35, falloffMin: 0.65, spreadDeg: 1.2, projectileSpeed: 0, splashRadius: 0, moveMult: 1 },
    { damage: [14, 40], pellets: [1, 1], rpm: [180, 800], magSize: [15, 45], reloadMs: [1600, 3000], range: [70, 180], spreadDeg: [0.3, 3], moveMult: [0.92, 1.05] },
    ['hitscan', 'projectile'],
  ),
  shotgun: spec(
    { weaponClass: 'shotgun', fireMode: 'hitscan', auto: false, damage: 11, pellets: 8, headMult: 1.25, rpm: 70, magSize: 6, reloadMs: 2600, range: 30, falloffStart: 7, falloffMin: 0.3, spreadDeg: 6, projectileSpeed: 0, splashRadius: 0, moveMult: 1 },
    { damage: [5, 14], pellets: [4, 12], rpm: [40, 180], magSize: [2, 10], reloadMs: [1800, 3600], range: [15, 40], spreadDeg: [3, 12], headMult: [1, 1.5], moveMult: [0.9, 1.05] },
    ['hitscan'],
  ),
  sniper: spec(
    { weaponClass: 'sniper', fireMode: 'hitscan', auto: false, damage: 85, pellets: 1, headMult: 2.5, rpm: 40, magSize: 5, reloadMs: 3000, range: 220, falloffStart: 150, falloffMin: 0.9, spreadDeg: 0.1, projectileSpeed: 0, splashRadius: 0, moveMult: 0.88 },
    { damage: [60, 95], pellets: [1, 1], rpm: [30, 60], magSize: [1, 10], reloadMs: [2200, 4000], range: [150, 220], spreadDeg: [0, 0.6], headMult: [2, 2.5], moveMult: [0.8, 0.95] },
    ['hitscan'],
  ),
  launcher: spec(
    { weaponClass: 'launcher', fireMode: 'projectile', auto: false, damage: 70, pellets: 1, headMult: 1, rpm: 50, magSize: 4, reloadMs: 3000, range: 90, falloffStart: 90, falloffMin: 1, spreadDeg: 0.5, projectileSpeed: 34, splashRadius: 3, moveMult: 0.85 },
    { damage: [40, 90], pellets: [1, 1], rpm: [30, 75], magSize: [1, 8], reloadMs: [2200, 4000], range: [40, 120], projectileSpeed: [18, 60], splashRadius: [1.5, 4], headMult: [1, 1], moveMult: [0.8, 0.92], spreadDeg: [0, 2] },
    ['projectile'],
  ),
};

export const PRESET_IDS = ['pistol', 'rifle', 'shotgun'] as const satisfies readonly WeaponClass[];

const NUMERIC_KEYS = Object.keys(GLOBAL_BOUNDS) as NumericStat[];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clampNum(v: number, r: Range): number {
  return Math.min(r[1], Math.max(r[0], v));
}

export function boundsFor(cls: WeaponClass, key: NumericStat, arch?: Archetype): Range {
  const g = GLOBAL_BOUNDS[key];
  const c = (arch ? BALANCE_TABLE[arch].bounds[key] : undefined) ?? CLASS_SPECS[cls].bounds[key];
  if (!c) return g;
  return [Math.max(g[0], c[0]), Math.min(g[1], c[1])];
}

export function sanitizeName(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  let out = '';
  for (const ch of v) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) continue;
    out += ch;
    if (out.length >= MAX_NAME) break;
  }
  out = out.trim().replace(/\s+/g, ' ');
  return out.length > 0 ? out : fallback;
}

function pickClass(v: unknown): WeaponClass {
  return typeof v === 'string' && (WEAPON_CLASSES as readonly string[]).includes(v) ? (v as WeaponClass) : 'rifle';
}

function round(v: number, step: number): number {
  return Math.round(Math.round(v / step) * step * 1e6) / 1e6;
}

export function sustainedDps(w: Pick<WeaponStats, 'damage' | 'pellets' | 'rpm' | 'magSize' | 'reloadMs'>): number {
  const shotDamage = w.damage * w.pellets;
  const cycleShots = w.magSize;
  const fireTime = (cycleShots * 60) / w.rpm;
  const cycleTime = fireTime + w.reloadMs / 1000;
  const burstDps = (shotDamage * w.rpm) / 60;
  const sustained = (shotDamage * cycleShots) / cycleTime;
  return Math.max(sustained, burstDps * 0.85);
}

function finish(out: WeaponStats): void {
  out.damage = Math.max(0.5, Math.floor(out.damage * 2 + 1e-6) / 2);
  out.headMult = round(out.headMult, 0.05);
  out.falloffMin = round(out.falloffMin, 0.01);
  out.spreadDeg = round(out.spreadDeg, 0.05);
  out.moveMult = round(out.moveMult, 0.01);
  out.range = Math.round(out.range);
  out.falloffStart = Math.round(Math.min(out.falloffStart, out.range));
}

function clampOnce(raw: unknown): WeaponStats {
  const src = isRecord(raw) ? raw : {};
  const weaponClass = pickClass(src.weaponClass ?? src.class);
  const cs = CLASS_SPECS[weaponClass];
  const d = cs.defaults;
  const out: WeaponStats = { ...d };
  out.name = sanitizeName(src.name, d.name);
  const mode = src.fireMode;
  out.fireMode = typeof mode === 'string' && (cs.modes as readonly string[]).includes(mode) ? (mode as FireMode) : (cs.modes[0] ?? 'hitscan');
  out.auto = typeof src.auto === 'boolean' ? src.auto : d.auto;
  const arch = archetypeOf(out);
  const trigger = BALANCE_TABLE[arch].trigger;
  if (weaponClass === 'sniper' || weaponClass === 'launcher' || trigger === 'semi') out.auto = false;
  if (trigger === 'auto') out.auto = true;
  const bounds = (key: NumericStat) => boundsFor(weaponClass, key, arch);
  for (const key of NUMERIC_KEYS) {
    const v = src[key];
    const n = typeof v === 'number' && Number.isFinite(v) ? v : d[key];
    out[key] = clampNum(n, bounds(key));
  }
  out.pellets = Math.round(out.pellets);
  out.magSize = Math.round(out.magSize);
  out.rpm = Math.round(out.rpm);
  out.reloadMs = Math.round(out.reloadMs);
  if (out.fireMode === 'hitscan') {
    out.projectileSpeed = 0;
    out.splashRadius = 0;
  } else if (out.projectileSpeed <= 0) {
    out.projectileSpeed = Math.max(bounds('projectileSpeed')[0], 30);
  }
  if (out.damage * out.pellets > MAX_SHOT_DAMAGE) out.damage = MAX_SHOT_DAMAGE / out.pellets;
  finish(out);
  const fitted = fitEnvelope(out, bounds, MAX_SHOT_DAMAGE);
  finish(fitted);
  return fitted;
}

export function clampWeapon(raw: unknown): WeaponStats {
  let cur = clampOnce(raw);
  for (let i = 0; i < 8; i++) {
    const next = clampOnce(cur);
    if (weaponsEqual(next, cur)) return next;
    cur = next;
  }
  return cur;
}

export function presetWeapon(cls: WeaponClass): WeaponStats {
  const d = CLASS_SPECS[cls].defaults;
  return clampWeapon({ ...d, name: presetName(cls) });
}

export function presetName(cls: WeaponClass): string {
  const names: Record<WeaponClass, string> = {
    pistol: 'Corgi P9',
    smg: 'Biscuit SMG',
    rifle: 'Barista AR',
    shotgun: 'Espresso 12',
    sniper: 'Long Latte',
    launcher: 'Muffin Mortar',
  };
  return names[cls];
}

export function fireIntervalMs(w: Pick<WeaponStats, 'rpm'>): number {
  return 60000 / w.rpm;
}

export function weaponsEqual(a: WeaponStats, b: WeaponStats): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
