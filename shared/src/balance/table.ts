import type { StatBounds, WeaponClass, WeaponStats } from '../weapon.ts';
import { waveSpec } from '../zombies.ts';

export const ARCHETYPES = ['pistol', 'smg', 'rifle', 'heavy', 'shotgun', 'sniper', 'crossbow', 'launcher', 'energy'] as const;
export type Archetype = (typeof ARCHETYPES)[number];

export interface Handling {
  sprintMult: number;
  sprintAdd: number;
  crouchMult: number;
  airMult: number;
  recoilPitch: number;
  recoilYaw: number;
  recovery: number;
}

export interface FarCheck {
  range: number;
  ttkMax: number;
}

export interface Envelope {
  refRange: number;
  ttkMin: number;
  ttkMax: number;
  far: readonly FarCheck[];
  dpsMax: number;
  dpsCap: number;
  headOneShot: boolean;
}

export interface ArchetypeRow {
  id: Archetype;
  label: string;
  classes: readonly WeaponClass[];
  keywords: readonly string[];
  trigger: 'auto' | 'semi' | 'any';
  reference: Omit<WeaponStats, 'name' | 'weaponClass'>;
  bounds: Partial<StatBounds>;
  handling: Handling;
  envelope: Envelope;
}

export const TTK_FLOOR = 0.15;
export const ONE_SHOT_BODY_HP = 100;
export const HEAD_SHOT_CAP = 99.5;

export interface ZombieTierSpec {
  id: string;
  wave: number;
  hp: number;
  speed: number;
}

export const ZOMBIE_TIER_WAVES = [1, 5, 10, 20] as const;

export const ZOMBIE_TIERS: readonly ZombieTierSpec[] = ZOMBIE_TIER_WAVES.map(wave => {
  const s = waveSpec(wave, 1);
  return { id: `wave${wave}`, wave, hp: s.hp, speed: s.speed };
});

export const SIM_RANGES = [5, 10, 25, 50] as const;

export const BALANCE_TABLE: Record<Archetype, ArchetypeRow> = {
  pistol: {
    id: 'pistol',
    label: 'Pistol',
    classes: ['pistol'],
    keywords: [],
    trigger: 'any',
    reference: { fireMode: 'hitscan', auto: false, damage: 26, pellets: 1, headMult: 2, rpm: 260, magSize: 12, reloadMs: 1300, range: 60, falloffStart: 20, falloffMin: 0.6, spreadDeg: 0.8, projectileSpeed: 0, splashRadius: 0, moveMult: 1.1 },
    bounds: {},
    handling: { sprintMult: 2, sprintAdd: 1.2, crouchMult: 0.7, airMult: 1.8, recoilPitch: 1.6, recoilYaw: 0.4, recovery: 9 },
    envelope: { refRange: 10, ttkMin: 0.45, ttkMax: 1.3, far: [{ range: 25, ttkMax: 1.9 }], dpsMax: 120, dpsCap: 200, headOneShot: false },
  },
  smg: {
    id: 'smg',
    label: 'SMG',
    classes: ['smg'],
    keywords: [],
    trigger: 'any',
    reference: { fireMode: 'hitscan', auto: true, damage: 13, pellets: 1, headMult: 1.5, rpm: 800, magSize: 32, reloadMs: 1900, range: 45, falloffStart: 12, falloffMin: 0.5, spreadDeg: 2.2, projectileSpeed: 0, splashRadius: 0, moveMult: 1.08 },
    bounds: {},
    handling: { sprintMult: 1.6, sprintAdd: 1, crouchMult: 0.75, airMult: 1.5, recoilPitch: 0.55, recoilYaw: 0.35, recovery: 10 },
    envelope: { refRange: 10, ttkMin: 0.4, ttkMax: 1.05, far: [{ range: 25, ttkMax: 2.8 }], dpsMax: 150, dpsCap: 300, headOneShot: false },
  },
  rifle: {
    id: 'rifle',
    label: 'Rifle',
    classes: ['rifle'],
    keywords: [],
    trigger: 'any',
    reference: { fireMode: 'hitscan', auto: true, damage: 21, pellets: 1, headMult: 1.8, rpm: 480, magSize: 30, reloadMs: 2100, range: 120, falloffStart: 35, falloffMin: 0.65, spreadDeg: 1, projectileSpeed: 0, splashRadius: 0, moveMult: 1 },
    bounds: {},
    handling: { sprintMult: 2.2, sprintAdd: 1.5, crouchMult: 0.65, airMult: 2, recoilPitch: 0.8, recoilYaw: 0.3, recovery: 8 },
    envelope: { refRange: 10, ttkMin: 0.4, ttkMax: 1.05, far: [{ range: 25, ttkMax: 1.4 }, { range: 50, ttkMax: 2.4 }], dpsMax: 140, dpsCap: 300, headOneShot: false },
  },
  heavy: {
    id: 'heavy',
    label: 'Heavy',
    classes: ['smg', 'rifle'],
    keywords: ['minigun', 'gatling', 'chaingun', 'vulcan', 'lmg', 'machine gun', 'machinegun', 'heavy', 'autocannon'],
    trigger: 'auto',
    reference: { fireMode: 'hitscan', auto: true, damage: 12, pellets: 1, headMult: 1.4, rpm: 950, magSize: 100, reloadMs: 3600, range: 60, falloffStart: 15, falloffMin: 0.5, spreadDeg: 2.6, projectileSpeed: 0, splashRadius: 0, moveMult: 0.86 },
    bounds: { damage: [8, 22], rpm: [600, 1100], magSize: [60, 120], reloadMs: [2800, 4000], moveMult: [0.8, 0.92], spreadDeg: [1.5, 5], range: [35, 90], falloffMin: [0.4, 0.7], headMult: [1, 1.5] },
    handling: { sprintMult: 2.5, sprintAdd: 2, crouchMult: 0.6, airMult: 2.2, recoilPitch: 0.35, recoilYaw: 0.45, recovery: 6 },
    envelope: { refRange: 10, ttkMin: 0.4, ttkMax: 1.15, far: [{ range: 25, ttkMax: 2.4 }], dpsMax: 150, dpsCap: 320, headOneShot: false },
  },
  shotgun: {
    id: 'shotgun',
    label: 'Shotgun',
    classes: ['shotgun'],
    keywords: [],
    trigger: 'any',
    reference: { fireMode: 'hitscan', auto: false, damage: 11, pellets: 8, headMult: 1.25, rpm: 75, magSize: 6, reloadMs: 2500, range: 30, falloffStart: 7, falloffMin: 0.3, spreadDeg: 5.5, projectileSpeed: 0, splashRadius: 0, moveMult: 1 },
    bounds: {},
    handling: { sprintMult: 1.25, sprintAdd: 0.8, crouchMult: 0.85, airMult: 1.3, recoilPitch: 3.2, recoilYaw: 0.8, recovery: 12 },
    envelope: { refRange: 5, ttkMin: 0.3, ttkMax: 1.4, far: [{ range: 10, ttkMax: 3.5 }], dpsMax: 140, dpsCap: 260, headOneShot: true },
  },
  sniper: {
    id: 'sniper',
    label: 'Sniper',
    classes: ['sniper'],
    keywords: [],
    trigger: 'semi',
    reference: { fireMode: 'hitscan', auto: false, damage: 85, pellets: 1, headMult: 2.5, rpm: 42, magSize: 5, reloadMs: 3000, range: 220, falloffStart: 150, falloffMin: 0.9, spreadDeg: 0.1, projectileSpeed: 0, splashRadius: 0, moveMult: 0.88 },
    bounds: {},
    handling: { sprintMult: 4, sprintAdd: 2.5, crouchMult: 0.5, airMult: 3, recoilPitch: 4.5, recoilYaw: 0.6, recovery: 7 },
    envelope: { refRange: 10, ttkMin: 0.9, ttkMax: 2.4, far: [{ range: 50, ttkMax: 2.4 }], dpsMax: 80, dpsCap: 120, headOneShot: true },
  },
  crossbow: {
    id: 'crossbow',
    label: 'Crossbow',
    classes: ['rifle', 'sniper', 'launcher'],
    keywords: ['crossbow', 'bow', 'longbow', 'ballista', 'harpoon', 'arbalest', 'speargun', 'spear'],
    trigger: 'semi',
    reference: { fireMode: 'projectile', auto: false, damage: 70, pellets: 1, headMult: 2, rpm: 55, magSize: 5, reloadMs: 2600, range: 160, falloffStart: 120, falloffMin: 0.85, spreadDeg: 0.2, projectileSpeed: 80, splashRadius: 0, moveMult: 0.95 },
    bounds: { damage: [40, 90], rpm: [30, 80], magSize: [1, 8], reloadMs: [1400, 3400], headMult: [1, 2.5], spreadDeg: [0, 1], projectileSpeed: [45, 120], splashRadius: [0, 3], range: [80, 200], moveMult: [0.85, 1] },
    handling: { sprintMult: 3, sprintAdd: 2, crouchMult: 0.6, airMult: 2.5, recoilPitch: 2.4, recoilYaw: 0.4, recovery: 8 },
    envelope: { refRange: 10, ttkMin: 0.7, ttkMax: 2.2, far: [{ range: 50, ttkMax: 2.8 }], dpsMax: 90, dpsCap: 120, headOneShot: true },
  },
  launcher: {
    id: 'launcher',
    label: 'Launcher',
    classes: ['launcher'],
    keywords: [],
    trigger: 'semi',
    reference: { fireMode: 'projectile', auto: false, damage: 70, pellets: 1, headMult: 1, rpm: 50, magSize: 4, reloadMs: 3000, range: 90, falloffStart: 90, falloffMin: 1, spreadDeg: 0.5, projectileSpeed: 34, splashRadius: 3, moveMult: 0.85 },
    bounds: {},
    handling: { sprintMult: 2, sprintAdd: 1.5, crouchMult: 0.8, airMult: 1.8, recoilPitch: 3.5, recoilYaw: 0.8, recovery: 7 },
    envelope: { refRange: 10, ttkMin: 0.8, ttkMax: 2.8, far: [{ range: 25, ttkMax: 3.2 }], dpsMax: 80, dpsCap: 160, headOneShot: false },
  },
  energy: {
    id: 'energy',
    label: 'Energy',
    classes: ['rifle', 'launcher'],
    keywords: ['staff', 'wand', 'scepter', 'sceptre', 'rod', 'orb', 'tome', 'plasma', 'laser', 'beam', 'ray', 'tesla', 'arc', 'ion', 'pulse'],
    trigger: 'any',
    reference: { fireMode: 'projectile', auto: false, damage: 36, pellets: 1, headMult: 1.5, rpm: 110, magSize: 8, reloadMs: 2200, range: 90, falloffStart: 40, falloffMin: 0.7, spreadDeg: 0.6, projectileSpeed: 55, splashRadius: 1.5, moveMult: 0.95 },
    bounds: { damage: [14, 80], rpm: [45, 600], magSize: [3, 40], reloadMs: [1400, 3400], projectileSpeed: [35, 90], splashRadius: [0, 2.5], headMult: [1, 2], moveMult: [0.85, 1.05], range: [50, 140], spreadDeg: [0, 2] },
    handling: { sprintMult: 1.5, sprintAdd: 1, crouchMult: 0.8, airMult: 1.5, recoilPitch: 1.2, recoilYaw: 0.3, recovery: 10 },
    envelope: { refRange: 10, ttkMin: 0.6, ttkMax: 2.2, far: [{ range: 25, ttkMax: 2.8 }], dpsMax: 110, dpsCap: 200, headOneShot: false },
  },
};

function hasWord(text: string, w: string): boolean {
  if (w.includes(' ')) return text.includes(w);
  return new RegExp(`(^|[^a-z])${w}(s|es)?([^a-z]|$)`).test(text);
}

export function archetypeOf(w: Pick<WeaponStats, 'weaponClass' | 'fireMode' | 'name'>): Archetype {
  const name = w.name.toLowerCase();
  const matches = (a: Archetype) => BALANCE_TABLE[a].classes.includes(w.weaponClass) && BALANCE_TABLE[a].keywords.some(k => hasWord(name, k));
  if (matches('heavy')) return 'heavy';
  if (matches('crossbow')) return 'crossbow';
  if (matches('energy') && w.fireMode === 'projectile') return 'energy';
  switch (w.weaponClass) {
    case 'pistol':
      return 'pistol';
    case 'smg':
      return 'smg';
    case 'rifle':
      return 'rifle';
    case 'shotgun':
      return 'shotgun';
    case 'sniper':
      return 'sniper';
    case 'launcher':
      return 'launcher';
  }
}
