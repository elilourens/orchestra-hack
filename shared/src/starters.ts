import { FORGE_STARTER_RAW } from './forgeStarters.gen.ts';
import { clampWeapon, type WeaponStats } from './weapon.ts';

export interface StarterWeapon {
  key: string;
  glbUrl: string;
  muzzle: [number, number, number];
  stats: WeaponStats;
}

export interface StarterRaw {
  key: string;
  muzzle: number[];
  raw: Record<string, unknown>;
}

export const STARTER_RAW: { key: string; muzzle: [number, number, number]; raw: Record<string, unknown> }[] = [
  {
    key: 'croc',
    muzzle: [0, 0.06, -0.38],
    raw: { name: 'Croc Revolver', weaponClass: 'pistol', fireMode: 'hitscan', auto: false, damage: 38, headMult: 2.2, rpm: 140, magSize: 6, reloadMs: 1900, range: 70, falloffStart: 25, falloffMin: 0.6, spreadDeg: 0.5, moveMult: 1.06 },
  },
  {
    key: 'minigun',
    muzzle: [0, 0.02, -0.66],
    raw: { name: 'Plasma Minigun', weaponClass: 'smg', fireMode: 'hitscan', auto: true, damage: 10, headMult: 1.4, rpm: 1000, magSize: 60, reloadMs: 2600, range: 50, falloffStart: 14, falloffMin: 0.5, spreadDeg: 3, moveMult: 1 },
  },
  {
    key: 'wyvern',
    muzzle: [0, 0.08, -0.91],
    raw: { name: 'Frost Wyvern Crossbow', weaponClass: 'sniper', fireMode: 'hitscan', auto: false, damage: 80, headMult: 2.3, rpm: 36, magSize: 4, reloadMs: 3200, range: 200, falloffStart: 140, falloffMin: 0.9, spreadDeg: 0.1, moveMult: 0.9 },
  },
  {
    key: 'icestaff',
    muzzle: [0, 0.1, -1.0],
    raw: { name: 'Glacier Ice Staff', weaponClass: 'launcher', fireMode: 'projectile', auto: false, damage: 60, headMult: 1, rpm: 60, magSize: 5, reloadMs: 2600, range: 90, projectileSpeed: 40, splashRadius: 2.5, moveMult: 0.9 },
  },
  {
    key: 'hammer',
    muzzle: [0, 0.2, -0.47],
    raw: { name: 'Goblin Scrap Hammer', weaponClass: 'shotgun', fireMode: 'hitscan', auto: false, damage: 13, pellets: 7, headMult: 1.2, rpm: 75, magSize: 4, reloadMs: 2400, range: 18, falloffStart: 6, falloffMin: 0.3, spreadDeg: 8, moveMult: 1.02 },
  },
];

export const STARTER_WEAPONS: readonly StarterWeapon[] = STARTER_RAW.map(s => ({
  key: s.key,
  glbUrl: `/weapons/${s.key}.glb`,
  muzzle: s.muzzle,
  stats: clampWeapon(s.raw),
}));

export const FORGE_STARTER_WEAPONS: readonly StarterWeapon[] = FORGE_STARTER_RAW.map(s => ({
  key: `forge-${s.key}`,
  glbUrl: `/api/forge/starter/weapons/${s.key}.glb`,
  muzzle: [s.muzzle[0] ?? 0, s.muzzle[1] ?? 0, s.muzzle[2] ?? 0],
  stats: clampWeapon(s.raw),
}));

const STARTER_URL_RE = /^\/weapons\/[a-z0-9-]{1,40}\.glb$/;

export function isStarterGlbUrl(url: string): boolean {
  return STARTER_URL_RE.test(url) && STARTER_WEAPONS.some(s => s.glbUrl === url);
}

export function starterByUrl(url: string): StarterWeapon | undefined {
  return STARTER_WEAPONS.find(s => s.glbUrl === url) ?? FORGE_STARTER_WEAPONS.find(s => s.glbUrl === url);
}
