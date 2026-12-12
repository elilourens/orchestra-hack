import { createHash } from 'node:crypto';
import { type FireMode, type WeaponClass, CLASS_SPECS, clampWeapon, normalizePrompt, sanitizeName, type WeaponStats } from '@oh/shared';
import type { Role } from './geometry/mesh.ts';

export interface PromptTraits {
  weaponClass: WeaponClass;
  fireMode: FireMode;
  auto: boolean;
  themes: string[];
  words: string[];
  seed: number;
}

const CLASS_WORDS: [WeaponClass, string[]][] = [
  ['launcher', ['launcher', 'rocket', 'bazooka', 'rpg', 'mortar', 'cannon', 'grenade', 'missile', 'artillery']],
  ['sniper', ['sniper', 'marksman', 'railgun', 'longshot', 'long rifle', 'anti-materiel', 'scoped']],
  ['shotgun', ['shotgun', 'blunderbuss', 'scattergun', 'boomstick', 'buckshot', 'shot gun', 'coach gun']],
  ['smg', ['smg', 'submachine', 'sub-machine', 'uzi', 'machine pistol', 'personal defense', 'pdw']],
  ['pistol', ['pistol', 'revolver', 'handgun', 'derringer', 'sidearm', 'six-shooter', 'flintlock', 'hand cannon', 'blaster pistol']],
  ['rifle', ['carbine', 'assault', 'minigun', 'gatling', 'machine gun', 'lmg', 'musket', 'crossbow', 'bow', 'repeater']],
];

const PROJECTILE_WORDS = ['plasma', 'crossbow', 'bow', 'bolt', 'harpoon', 'rocket', 'grenade', 'launcher', 'fireball', 'orb', 'goo', 'slime', 'arrow', 'cannon', 'mortar', 'bubble'];
const AUTO_WORDS = ['minigun', 'gatling', 'machine gun', 'automatic', 'auto', 'rapid', 'smg', 'uzi', 'chaingun', 'spray', 'lmg', 'assault'];
const SEMI_WORDS = ['revolver', 'crossbow', 'bow', 'musket', 'flintlock', 'single shot', 'bolt action', 'sniper', 'blunderbuss'];

export const THEMES: Record<string, string[]> = {
  steampunk: ['steampunk', 'brass', 'clockwork', 'gear', 'steam', 'victorian', 'boiler'],
  frost: ['frost', 'ice', 'icy', 'frozen', 'snow', 'glacier', 'winter', 'crystal'],
  fire: ['fire', 'flame', 'lava', 'magma', 'inferno', 'ember', 'molten', 'dragon'],
  plasma: ['plasma', 'laser', 'energy', 'neon', 'cyber', 'sci-fi', 'scifi', 'futuristic', 'pulse', 'ion', 'photon'],
  beast: ['crocodile', 'croc', 'shark', 'wyvern', 'dragon', 'beast', 'wolf', 'gator', 'alligator', 'serpent', 'snake'],
  bone: ['bone', 'skull', 'skeleton', 'necro', 'undead', 'goblin', 'tribal', 'orc'],
  scrap: ['scrap', 'junk', 'rusty', 'rust', 'wasteland', 'post-apocalyptic', 'salvage', 'goblin', 'makeshift'],
  wood: ['wood', 'wooden', 'pirate', 'medieval', 'oak', 'rustic', 'frontier', 'western', 'musket'],
  gold: ['gold', 'golden', 'royal', 'ornate', 'regal', 'luxury'],
  toxic: ['toxic', 'acid', 'poison', 'radioactive', 'slime', 'goo', 'venom'],
  wing: ['wyvern', 'wing', 'winged', 'bat', 'angel', 'feather'],
};

export function hashSeed(text: string): number {
  return createHash('sha256').update(text).digest().readUInt32LE(0);
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hasWord(text: string, w: string): boolean {
  if (w.includes(' ') || w.includes('-')) return text.includes(w);
  return new RegExp(`(^|[^a-z])${w}(s|es)?([^a-z]|$)`).test(text);
}

export function classifyPrompt(prompt: string): PromptTraits {
  const text = normalizePrompt(prompt);
  let weaponClass: WeaponClass = 'rifle';
  let bestPos = -1;
  for (const [cls, words] of CLASS_WORDS) {
    for (const w of words) {
      if (!hasWord(text, w)) continue;
      const pos = text.lastIndexOf(w);
      if (pos > bestPos) {
        weaponClass = cls;
        bestPos = pos;
      }
    }
  }
  const spec = CLASS_SPECS[weaponClass];
  const wantsProjectile = PROJECTILE_WORDS.some(w => hasWord(text, w));
  const fireMode: FireMode = wantsProjectile && spec.modes.includes('projectile') ? 'projectile' : spec.modes[0] ?? 'hitscan';
  let auto = spec.defaults.auto;
  if (AUTO_WORDS.some(w => hasWord(text, w))) auto = true;
  if (SEMI_WORDS.some(w => hasWord(text, w))) auto = false;
  if (weaponClass === 'sniper' || weaponClass === 'launcher') auto = false;
  const themes = Object.entries(THEMES)
    .filter(([, ws]) => ws.some(w => hasWord(text, w)))
    .map(([t]) => t);
  return { weaponClass, fireMode, auto, themes, words: text.split(/[^a-z0-9-]+/).filter(Boolean), seed: hashSeed(text) };
}

export const THEME_COLORS: Record<string, Partial<Record<Role, string>>> = {
  steampunk: { primary: '#6b4a2b', secondary: '#3a2a1c', accent: '#b5651d', metal: '#8c8378', brass: '#c9973a', wood: '#7a4a24' },
  frost: { primary: '#cfe8f5', secondary: '#4f7fa8', accent: '#7fd6ff', metal: '#b8c8d8', glass: '#a8e6ff', emissive: '#7ff0ff', bone: '#e8f4ff' },
  fire: { primary: '#5a1a10', secondary: '#2a1410', accent: '#ff7a1a', metal: '#5c5048', emissive: '#ff8a20', glass: '#ffb060' },
  plasma: { primary: '#2a3140', secondary: '#151a24', accent: '#ff7a1a', metal: '#9aa4b4', emissive: '#4ff0ff', glass: '#80ffff' },
  beast: { primary: '#3f6b3a', secondary: '#2a3a22', accent: '#c9a050', bone: '#efe6c8', metal: '#7d7a70' },
  bone: { primary: '#d9cfae', secondary: '#4a3a2a', accent: '#8a1f1f', bone: '#efe6c8', metal: '#6f6a60' },
  scrap: { primary: '#7a5a3a', secondary: '#3b3530', accent: '#c45a1a', metal: '#7d6f62' },
  wood: { primary: '#6b4325', secondary: '#3a2a1c', accent: '#a07a3a', wood: '#7a4a24', metal: '#5f5f5f', brass: '#b8893a' },
  gold: { primary: '#d4af37', secondary: '#3a2a10', accent: '#f5e08a', metal: '#e0c060', brass: '#d4af37' },
  toxic: { primary: '#3c4a2a', secondary: '#1e241a', accent: '#9aff3a', emissive: '#9aff3a', glass: '#b8ff60', metal: '#6f7a66' },
  wing: { primary: '#5a3a6a', bone: '#e8dcc0', accent: '#a080c0' },
};

export function themeColors(themes: readonly string[]): Partial<Record<Role, string>> {
  const out: Partial<Record<Role, string>> = {};
  for (const t of [...themes].reverse()) Object.assign(out, THEME_COLORS[t] ?? {});
  return out;
}

const NAME_NOUNS: Record<WeaponClass, string[]> = {
  pistol: ['Sidearm', 'Pistol', 'Revolver'],
  smg: ['Buzzer', 'SMG', 'Sprayer'],
  rifle: ['Rifle', 'Carbine', 'Repeater'],
  shotgun: ['Scattergun', 'Shotgun', 'Boomstick'],
  sniper: ['Longshot', 'Marksman', 'Needle'],
  launcher: ['Launcher', 'Cannon', 'Mortar'],
};

const STOP = new Set(['a', 'an', 'the', 'with', 'of', 'and', 'that', 'which', 'made', 'from', 'for', 'in', 'on', 'to', 'its', 'it', 'is', 'very', 'big', 'small', 'glowing']);

const CLASS_NOUN_WORDS = new Set(CLASS_WORDS.flatMap(([, ws]) => ws.filter(w => !w.includes(' ') && !w.includes('-'))).concat(['rifle', 'blaster', 'gun']));

export function nameFromPrompt(prompt: string, traits: PromptTraits): string {
  const words = traits.words.filter(w => !STOP.has(w) && w.length > 2 && !/^\d+$/.test(w));
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  const nounWord = [...words].reverse().find(w => CLASS_NOUN_WORDS.has(w));
  const nouns = NAME_NOUNS[traits.weaponClass];
  const noun = nounWord ? cap(nounWord) : nouns[traits.seed % nouns.length]!;
  const picked = words.filter(w => w !== nounWord && !CLASS_NOUN_WORDS.has(w)).slice(0, 2);
  return sanitizeName([...picked.map(cap), noun].join(' '), noun);
}

export function deriveStats(prompt: string, traits: PromptTraits, overrides: unknown = null, nameHint: string | null = null): WeaponStats {
  const spec = CLASS_SPECS[traits.weaponClass];
  const r = rng(traits.seed ^ 0x9e3779b9);
  const d = spec.defaults;
  const jitter = (v: number, amt: number) => v * (1 + (r() * 2 - 1) * amt);
  const raw: Record<string, unknown> = {
    ...d,
    name: nameHint ?? nameFromPrompt(prompt, traits),
    weaponClass: traits.weaponClass,
    fireMode: traits.fireMode,
    auto: traits.auto,
    damage: jitter(d.damage, 0.15),
    rpm: jitter(d.rpm, 0.15),
    magSize: jitter(d.magSize, 0.2),
    reloadMs: jitter(d.reloadMs, 0.12),
    spreadDeg: jitter(d.spreadDeg, 0.2),
    range: jitter(d.range, 0.1),
  };
  if (traits.fireMode === 'projectile' && d.projectileSpeed <= 0) {
    raw.projectileSpeed = 45 + r() * 40;
    raw.splashRadius = traits.themes.includes('plasma') || traits.themes.includes('fire') ? 1 + r() : 0;
  }
  if (traits.auto && !d.auto) {
    raw.rpm = Math.max(Number(raw.rpm), (spec.bounds.rpm?.[0] ?? 300) * 1.4);
    raw.damage = Number(raw.damage) * 0.75;
  }
  if (overrides && typeof overrides === 'object') {
    const o = overrides as Record<string, unknown>;
    for (const [k, v] of Object.entries(o)) {
      if (k === 'name' && typeof v === 'string') raw.name = v;
      else if (k === 'weaponClass' || k === 'class') raw.weaponClass = v;
      else if (k === 'fireMode' && typeof v === 'string') raw.fireMode = v;
      else if (k === 'auto' && typeof v === 'boolean') raw.auto = v;
      else if (typeof v === 'number' && Number.isFinite(v) && k in d) raw[k] = v;
    }
  }
  return clampWeapon(raw);
}
