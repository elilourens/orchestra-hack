import { clampWeapon, normalizePrompt, presetWeapon, type WeaponClass, WEAPON_CLASSES } from '@oh/shared';
import type { CharacterLook, OwnedCharacter, OwnedWeapon } from './types.ts';

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rng(seed: number): () => number {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CLASS_WORDS: [WeaponClass, RegExp][] = [
  ['shotgun', /shotgun|scatter|boomstick|blunder/],
  ['sniper', /sniper|rifle scope|long|marksman|rail/],
  ['launcher', /launch|rocket|mortar|grenade|cannon/],
  ['smg', /smg|uzi|sub ?machine|spray|rapid/],
  ['pistol', /pistol|revolver|handgun|sidearm|derringer/],
  ['rifle', /rifle|carbine|assault|ar\b/],
];

export function classFromPrompt(prompt: string): WeaponClass {
  const p = normalizePrompt(prompt);
  for (const [cls, re] of CLASS_WORDS) if (re.test(p)) return cls;
  return WEAPON_CLASSES[hashString(p) % WEAPON_CLASSES.length]!;
}

function titleCase(s: string): string {
  return s.replace(/\b\w/g, c => c.toUpperCase());
}

export function mockWeaponStats(prompt: string) {
  const cls = classFromPrompt(prompt);
  const base = presetWeapon(cls);
  const r = rng(hashString(normalizePrompt(prompt)));
  const jitter = (v: number, amt: number) => v * (1 + (r() * 2 - 1) * amt);
  const words = normalizePrompt(prompt).split(' ').filter(w => w.length > 2).slice(0, 3);
  return clampWeapon({
    ...base,
    name: titleCase(words.join(' ')) || base.name,
    damage: jitter(base.damage, 0.25),
    rpm: jitter(base.rpm, 0.25),
    magSize: jitter(base.magSize, 0.3),
    reloadMs: jitter(base.reloadMs, 0.2),
    range: jitter(base.range, 0.2),
    spreadDeg: jitter(base.spreadDeg, 0.4),
  });
}

const FURS = ['#c98a4b', '#e3c79f', '#3b2a20', '#8a8f96', '#f1ece4'];
const OUTFITS = ['#3d4a3a', '#5b1e1e', '#24303f', '#4a3b2a', '#2b2b2b', '#6b5a3e'];
const ACCENTS = ['#b3261e', '#d9a441', '#8fae5b', '#7f8fa6', '#c9c1b4'];
const EYES = ['#f2e7c9', '#e0403a', '#a6e36b', '#89c4ff'];

export function mockLook(prompt: string): CharacterLook {
  const p = normalizePrompt(prompt);
  const r = rng(hashString(p));
  const pickOf = <T>(arr: readonly T[]) => arr[Math.floor(r() * arr.length)]!;
  const hat: CharacterLook['hat'] = /hood|cloak|monk/.test(p) ? 'hood' : /crown|king|queen/.test(p) ? 'crown' : /cap|hat|chef/.test(p) ? 'cap' : /horn|demon|devil/.test(p) ? 'horns' : pickOf(['none', 'hood', 'cap', 'none'] as const);
  const extra: CharacterLook['extra'] = /cape|cloak|vampire/.test(p) ? 'cape' : /scarf|winter/.test(p) ? 'scarf' : /pack|scout|survivor/.test(p) ? 'backpack' : pickOf(['none', 'scarf', 'cape', 'backpack'] as const);
  const eyes = /zombie|undead|rotting/.test(p) ? '#a6e36b' : /demon|blood|vampire/.test(p) ? '#e0403a' : pickOf(EYES);
  return { fur: pickOf(FURS), outfit: pickOf(OUTFITS), accent: pickOf(ACCENTS), eyes, hat, extra };
}

export function characterName(prompt: string): string {
  const words = normalizePrompt(prompt).split(' ').filter(w => w.length > 2).slice(0, 3);
  return titleCase(words.join(' ')) || 'Nameless Corgi';
}

export const STARTER_WEAPONS: OwnedWeapon[] = (['pistol', 'rifle', 'shotgun'] as const).map(cls => {
  const stats = presetWeapon(cls);
  return { id: `preset:${cls}`, name: stats.name, stats, glbUrl: '', source: 'starter', prompt: '', generator: `preset:${cls}` };
});

export const STARTER_CHARACTERS: OwnedCharacter[] = [
  { id: 'starter:barista', name: 'Night Barista', prompt: '', source: 'starter', look: { fur: '#c98a4b', outfit: '#2b2b2b', accent: '#b3261e', eyes: '#f2e7c9', hat: 'cap', extra: 'none' } },
  { id: 'starter:ghost', name: 'Pale Pup', prompt: '', source: 'starter', look: { fur: '#f1ece4', outfit: '#24303f', accent: '#7f8fa6', eyes: '#89c4ff', hat: 'hood', extra: 'scarf' } },
];

export const BOT_NAMES = ['Biscuit', 'Waffles', 'Mochi', 'Pretzel', 'Nugget', 'Pickles', 'Dumpling', 'Toast', 'Bean', 'Crumpet'];

export function mockConceptImage(prompt: string, kind: 'weapon' | 'character'): string {
  const p = normalizePrompt(prompt);
  const r = rng(hashString(`${kind}:${p}`));
  const ink = '#ece4d6';
  const tint = '#8a5cff';
  const warm = '#f26b3f';
  let art: string;
  if (kind === 'character') {
    const look = mockLook(prompt);
    art = [
      `<ellipse cx="320" cy="300" rx="120" ry="90" fill="${look.outfit}" stroke="${ink}" stroke-width="4"/>`,
      `<path d="M240 170 L262 92 L300 158 Z" fill="${look.fur}" stroke="${ink}" stroke-width="4"/>`,
      `<path d="M400 170 L378 92 L340 158 Z" fill="${look.fur}" stroke="${ink}" stroke-width="4"/>`,
      `<ellipse cx="320" cy="190" rx="92" ry="70" fill="${look.fur}" stroke="${ink}" stroke-width="4"/>`,
      `<ellipse cx="320" cy="228" rx="40" ry="26" fill="${ink}" opacity="0.85"/>`,
      `<circle cx="288" cy="182" r="9" fill="${look.eyes}"/><circle cx="352" cy="182" r="9" fill="${look.eyes}"/>`,
      `<path d="M228 310 q92 ${40 + Math.round(r() * 30)} 184 0" fill="none" stroke="${look.accent}" stroke-width="10" stroke-linecap="round"/>`,
    ].join('');
  } else {
    const len = 260 + Math.round(r() * 140);
    const barrel = 80 + Math.round(r() * 120);
    const x0 = Math.round((640 - len - barrel) / 2);
    const y0 = 170 + Math.round(r() * 30);
    art = [
      `<rect x="${x0}" y="${y0}" width="${len}" height="${54 + Math.round(r() * 20)}" rx="10" fill="#2a2236" stroke="${ink}" stroke-width="4"/>`,
      `<rect x="${x0 + len - 6}" y="${y0 + 14}" width="${barrel}" height="18" rx="6" fill="#3a3046" stroke="${ink}" stroke-width="4"/>`,
      `<path d="M${x0 + 60} ${y0 + 60} l-22 ${90 + Math.round(r() * 30)} h48 l14 -${70 + Math.round(r() * 20)} z" fill="#2a2236" stroke="${ink}" stroke-width="4"/>`,
      `<rect x="${x0 + Math.round(len * 0.45)}" y="${y0 + 60}" width="34" height="${60 + Math.round(r() * 40)}" rx="6" fill="${warm}" stroke="${ink}" stroke-width="4"/>`,
      `<path d="M${x0} ${y0 + 10} l-${50 + Math.round(r() * 30)} 20 v40 l50 4 z" fill="#2a2236" stroke="${ink}" stroke-width="4"/>`,
      `<circle cx="${x0 + Math.round(len * 0.7)}" cy="${y0 + 26}" r="10" fill="${tint}"/>`,
    ].join('');
  }
  const grid = Array.from({ length: 9 }, (_, i) => `<path d="M0 ${48 * (i + 1)} H640" stroke="${ink}" stroke-opacity="0.05"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><rect width="640" height="480" fill="#110d17"/>${grid}${art}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
