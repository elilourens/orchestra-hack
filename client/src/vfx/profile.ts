import { archetypeOf, type Archetype, type WeaponStats } from '@oh/shared';
import { DECAL_DENT, DECAL_FROST, DECAL_GOO, DECAL_HOLE, DECAL_SCORCH, DECAL_SPLINTER } from './decals.ts';

export type Element = 'none' | 'fire' | 'frost' | 'ecto' | 'plague' | 'holy' | 'bone' | 'rust' | 'plasma' | 'swamp' | 'shock';
export type Rgb = readonly [number, number, number];
export type FlashShape = 'star' | 'cone' | 'ring' | 'puff' | 'shards' | 'breath' | 'twang';
export type TracerShape = 'streak' | 'hot' | 'beam' | 'pellet' | 'breath' | 'frost' | 'none';
export type CasingKind = 'brass' | 'shell' | 'bone' | 'none';
export type ProjectileShape = 'orb' | 'shard' | 'bolt' | 'flare' | 'skull';
export type TrailKind = 'fire' | 'frost' | 'ecto' | 'smoke' | 'plague' | 'sparkle' | 'rust' | 'none';
export type BlastKind = 'fire' | 'frost' | 'ecto' | 'plague' | 'holy' | 'shock' | 'rust';

export interface VfxProfile {
  id: string;
  name: string;
  archetype: Archetype;
  element: Element;
  core: Rgb;
  glow: Rgb;
  spark: Rgb;
  smokeTint: Rgb;
  flash: FlashShape;
  flashSize: number;
  tracer: TracerShape;
  tracerWidth: number;
  tracerSeg: number;
  tracerSpeed: number;
  tracerLinger: number;
  casing: CasingKind;
  smoke: number;
  heat: boolean;
  projectile: ProjectileShape;
  projSize: number;
  trail: TrailKind;
  trailRate: number;
  blast: BlastKind;
  shockwave: boolean;
  decal: number;
  decalTint: Rgb;
  shake: number;
  light: Rgb;
  lightPower: number;
  impactScale: number;
}

export interface WeaponLike {
  name: string;
  stats: WeaponStats;
  prompt?: string;
  key?: string;
}

interface Palette {
  core: Rgb;
  glow: Rgb;
  spark: Rgb;
  smoke: Rgb;
  light: Rgb;
}

export const PALETTES: Record<Element, Palette> = {
  none: { core: [2.4, 1.7, 0.8], glow: [1.0, 0.55, 0.18], spark: [2.0, 1.3, 0.5], smoke: [0.55, 0.53, 0.5], light: [1, 0.7, 0.35] },
  fire: { core: [2.6, 1.4, 0.4], glow: [1.5, 0.42, 0.08], spark: [2.3, 0.9, 0.2], smoke: [0.35, 0.3, 0.28], light: [1, 0.5, 0.15] },
  frost: { core: [1.6, 2.2, 2.7], glow: [0.35, 0.78, 1.5], spark: [1.3, 1.9, 2.5], smoke: [0.75, 0.86, 0.95], light: [0.45, 0.75, 1] },
  ecto: { core: [1.2, 2.7, 1.0], glow: [0.28, 1.45, 0.38], spark: [0.8, 2.3, 0.6], smoke: [0.45, 0.75, 0.48], light: [0.4, 1, 0.45] },
  plague: { core: [1.7, 2.1, 0.45], glow: [0.62, 0.95, 0.1], spark: [1.3, 1.7, 0.3], smoke: [0.5, 0.56, 0.3], light: [0.7, 0.9, 0.2] },
  holy: { core: [2.7, 2.5, 1.9], glow: [1.25, 1.05, 0.55], spark: [2.5, 2.3, 1.5], smoke: [0.85, 0.82, 0.72], light: [1, 0.92, 0.7] },
  bone: { core: [2.3, 1.95, 1.35], glow: [0.95, 0.72, 0.42], spark: [1.9, 1.55, 1.0], smoke: [0.6, 0.55, 0.47], light: [1, 0.82, 0.55] },
  rust: { core: [2.3, 1.25, 0.5], glow: [0.95, 0.36, 0.1], spark: [1.9, 0.95, 0.35], smoke: [0.45, 0.37, 0.32], light: [1, 0.55, 0.25] },
  plasma: { core: [2.5, 1.5, 2.7], glow: [1.25, 0.3, 1.45], spark: [2.1, 1.0, 2.5], smoke: [0.55, 0.45, 0.6], light: [0.9, 0.4, 1] },
  swamp: { core: [2.5, 2.0, 0.9], glow: [0.95, 0.82, 0.25], spark: [2.1, 1.6, 0.6], smoke: [0.5, 0.55, 0.42], light: [1, 0.85, 0.4] },
  shock: { core: [1.7, 2.0, 2.8], glow: [0.5, 0.72, 1.7], spark: [1.5, 1.9, 2.8], smoke: [0.6, 0.65, 0.75], light: [0.55, 0.7, 1] },
};

const ELEMENT_WORDS: [Element, string[]][] = [
  ['frost', ['frost', 'ice', 'icy', 'rime', 'rimefang', 'rimewing', 'glacier', 'glacial', 'snow', 'cryo', 'freeze', 'frozen', 'winter', 'chill', 'cold']],
  ['ecto', ['ecto', 'ectoplasm', 'ghost', 'ghostly', 'spirit', 'revenant', 'phantom', 'spectral', 'haunted', 'soul', 'wraith', 'banshee']],
  ['plague', ['plague', 'poison', 'toxic', 'pestilent', 'venom', 'acid', 'blight', 'rot', 'rotten', 'miasma', 'sludge']],
  ['holy', ['silver', 'holy', 'exorcist', 'absolution', 'blessed', 'divine', 'sacred', 'angel', 'saint', 'radiant']],
  ['shock', ['lightning', 'thunder', 'shock', 'volt', 'storm', 'tesla', 'electric', 'spark']],
  ['fire', ['fire', 'flame', 'ember', 'cinder', 'flare', 'burn', 'blaze', 'inferno', 'sunburst', 'magma', 'lava', 'dragon', 'pyro', 'scorch', 'torch', 'hellfire']],
  ['plasma', ['plasma', 'laser', 'ion', 'photon', 'neon', 'quantum']],
  ['swamp', ['croc', 'crocodile', 'gator', 'gatorjaw', 'swamp', 'bog', 'marsh', 'bayou']],
  ['rust', ['rust', 'rusty', 'nail', 'nailgun', 'rivet', 'riveter', 'rebar', 'junk', 'harpoon', 'gutspear']],
  ['bone', ['bone', 'bones', 'skull', 'scrap', 'scrapbone', 'grave', 'gravedigger', 'tally', 'tallyman', 'crypt', 'bonesaw', 'maul']],
];

function words(s: string): Set<string> {
  return new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}

export function elementOf(text: string): Element {
  const w = words(text);
  for (const [el, keys] of ELEMENT_WORDS) if (keys.some(k => w.has(k))) return el;
  return 'none';
}

function base(arch: Archetype): Omit<VfxProfile, 'id' | 'name' | 'archetype' | 'element' | 'core' | 'glow' | 'spark' | 'smokeTint' | 'light' | 'decalTint'> {
  const common = {
    flash: 'star' as FlashShape,
    flashSize: 1,
    tracer: 'streak' as TracerShape,
    tracerWidth: 0.022,
    tracerSeg: 5,
    tracerSpeed: 260,
    tracerLinger: 0,
    casing: 'brass' as CasingKind,
    smoke: 0.4,
    heat: false,
    projectile: 'orb' as ProjectileShape,
    projSize: 0.22,
    trail: 'smoke' as TrailKind,
    trailRate: 50,
    blast: 'fire' as BlastKind,
    shockwave: false,
    decal: DECAL_HOLE,
    shake: 0.05,
    lightPower: 1,
    impactScale: 1,
  };
  switch (arch) {
    case 'pistol':
      return { ...common, flash: 'star', flashSize: 0.9, smoke: 0.35 };
    case 'smg':
      return { ...common, flash: 'cone', flashSize: 0.7, tracerWidth: 0.016, tracerSeg: 3.5, smoke: 0.15, shake: 0.025, impactScale: 0.75 };
    case 'rifle':
      return { ...common, flash: 'cone', flashSize: 1, tracerWidth: 0.02, tracerSeg: 6, smoke: 0.3, shake: 0.04 };
    case 'heavy':
      return { ...common, flash: 'cone', flashSize: 1.15, tracer: 'hot', tracerWidth: 0.03, tracerSeg: 7, smoke: 0.2, heat: true, shake: 0.035, impactScale: 0.85 };
    case 'shotgun':
      return { ...common, flash: 'star', flashSize: 1.45, tracer: 'pellet', tracerWidth: 0.014, tracerSeg: 2.2, casing: 'shell', smoke: 0.85, shake: 0.1, impactScale: 0.7 };
    case 'sniper':
      return { ...common, flash: 'cone', flashSize: 1.6, tracer: 'beam', tracerWidth: 0.03, tracerSeg: 0, tracerSpeed: 0, tracerLinger: 1.1, smoke: 0.7, shake: 0.14, impactScale: 1.4, lightPower: 1.4 };
    case 'crossbow':
      return { ...common, flash: 'twang', flashSize: 0.6, tracer: 'none', casing: 'none', smoke: 0, projectile: 'bolt', projSize: 0.2, trail: 'sparkle', trailRate: 70, shake: 0.03, lightPower: 0.4 };
    case 'launcher':
      return { ...common, flash: 'puff', flashSize: 1.5, tracer: 'none', casing: 'none', smoke: 1, projectile: 'orb', projSize: 0.3, trail: 'smoke', trailRate: 90, shake: 0.08, lightPower: 1.3 };
    case 'energy':
      return { ...common, flash: 'ring', flashSize: 1, tracer: 'beam', tracerWidth: 0.04, tracerSpeed: 0, tracerSeg: 0, casing: 'none', smoke: 0, projectile: 'orb', projSize: 0.24, trail: 'sparkle', trailRate: 80, blast: 'shock', decal: DECAL_SCORCH, shake: 0.03 };
  }
}

function elementDecal(el: Element, fallback: number): number {
  switch (el) {
    case 'fire':
    case 'plasma':
    case 'shock':
      return DECAL_SCORCH;
    case 'frost':
      return DECAL_FROST;
    case 'ecto':
    case 'plague':
      return DECAL_GOO;
    case 'rust':
      return DECAL_SPLINTER;
    case 'holy':
      return DECAL_DENT;
    default:
      return fallback;
  }
}

function elementTrail(el: Element, fallback: TrailKind): TrailKind {
  switch (el) {
    case 'fire':
      return 'fire';
    case 'frost':
      return 'frost';
    case 'ecto':
      return 'ecto';
    case 'plague':
      return 'plague';
    case 'holy':
    case 'plasma':
    case 'shock':
      return 'sparkle';
    case 'rust':
      return 'rust';
    default:
      return fallback;
  }
}

function elementBlast(el: Element, fallback: BlastKind): BlastKind {
  switch (el) {
    case 'frost':
      return 'frost';
    case 'ecto':
      return 'ecto';
    case 'plague':
      return 'plague';
    case 'holy':
      return 'holy';
    case 'shock':
    case 'plasma':
      return 'shock';
    case 'rust':
      return 'rust';
    case 'fire':
      return 'fire';
    default:
      return fallback;
  }
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

type Tune = Partial<VfxProfile>;

const TUNED: Record<string, Tune> = {
  crocrevolver: { element: 'swamp', flash: 'star', flashSize: 1.35, smoke: 1.6, tracerWidth: 0.028, shake: 0.09, impactScale: 1.25, decal: DECAL_HOLE },
  plasmaminigun: { element: 'plasma', flash: 'cone', flashSize: 0.95, tracer: 'hot', tracerWidth: 0.034, tracerSeg: 8, tracerSpeed: 300, casing: 'brass', heat: true, smoke: 0.15, shake: 0.02, decal: DECAL_SCORCH, core: [2.7, 1.6, 0.7], glow: [1.5, 0.35, 1.1], spark: [2.4, 1.2, 0.6] },
  frostwyverncrossbow: { element: 'fire', flash: 'breath', flashSize: 1.3, tracer: 'breath', tracerWidth: 0.09, tracerSeg: 0, tracerSpeed: 0, tracerLinger: 0.9, casing: 'none', smoke: 0.2, trail: 'fire', projectile: 'flare', decal: DECAL_SCORCH, shake: 0.08, impactScale: 1.2 },
  glaciericestaff: { element: 'frost', flash: 'shards', flashSize: 1.2, projectile: 'shard', projSize: 0.32, trail: 'frost', trailRate: 110, blast: 'frost', decal: DECAL_FROST, shake: 0.06 },
  goblinscraphammer: { element: 'rust', flash: 'ring', flashSize: 1.4, shockwave: true, tracer: 'pellet', casing: 'none', smoke: 0.9, shake: 0.13, impactScale: 0.9, decal: DECAL_DENT },
  hunterssbonesaw: { element: 'bone', casing: 'bone', smoke: 0.7, flash: 'star' },
  huntersbonesaw: { element: 'bone', casing: 'bone', smoke: 0.7, flash: 'star' },
  brassjawrevolver: { element: 'none', flash: 'star', flashSize: 1.2, smoke: 0.9, casing: 'brass', tracerWidth: 0.026, decal: DECAL_DENT },
  cinderplasmaminigun: { element: 'fire', tracer: 'hot', tracerWidth: 0.032, heat: true, flash: 'cone', smoke: 0.3, decal: DECAL_SCORCH },
  ectoplasmrevenant: { element: 'ecto', flash: 'ring', projectile: 'skull', projSize: 0.28, trail: 'ecto', trailRate: 110, blast: 'ecto', casing: 'none', decal: DECAL_GOO },
  gatorjawsix: { element: 'swamp', flash: 'star', flashSize: 1.3, smoke: 1.4, tracerWidth: 0.026, shake: 0.08 },
  rimewingarbalest: { element: 'frost', flash: 'twang', projectile: 'shard', trail: 'frost', casing: 'none', decal: DECAL_FROST },
  bonecragmaul: { element: 'bone', flash: 'ring', flashSize: 1.3, shockwave: true, casing: 'none', smoke: 0.8, shake: 0.12, decal: DECAL_DENT },
  embergatling: { element: 'fire', tracer: 'hot', tracerWidth: 0.03, heat: true, casing: 'brass', flash: 'cone', decal: DECAL_SCORCH },
  gravediggerswake: { element: 'bone', flash: 'star', flashSize: 1.6, smoke: 1.4, casing: 'shell', shake: 0.12 },
  pestilentcorvid: { element: 'plague', flash: 'twang', projectile: 'bolt', trail: 'plague', trailRate: 90, blast: 'plague', decal: DECAL_GOO },
  outboardgutspear: { element: 'rust', flash: 'puff', projectile: 'bolt', projSize: 0.32, trail: 'rust', blast: 'rust', shockwave: true, decal: DECAL_SPLINTER },
  rimefangicestaff: { element: 'frost', flash: 'shards', projectile: 'shard', projSize: 0.3, trail: 'frost', trailRate: 110, blast: 'frost', decal: DECAL_FROST },
  roadsidesunburst: { element: 'fire', flash: 'puff', flashSize: 1.7, projectile: 'flare', projSize: 0.34, trail: 'fire', trailRate: 120, blast: 'fire', decal: DECAL_SCORCH, lightPower: 1.6 },
  rustdrumriveter: { element: 'rust', flash: 'cone', flashSize: 0.75, tracerWidth: 0.018, casing: 'brass', decal: DECAL_SPLINTER },
  scrapbonehammer: { element: 'bone', flash: 'ring', flashSize: 1.35, shockwave: true, casing: 'none', smoke: 0.8, shake: 0.12, decal: DECAL_DENT },
  absolutionsilver: { element: 'holy', flash: 'star', flashSize: 1.25, tracer: 'streak', tracerWidth: 0.026, casing: 'brass', smoke: 0.4, decal: DECAL_DENT },
  tallymanslastword: { element: 'bone', flash: 'cone', flashSize: 1.6, tracer: 'beam', tracerLinger: 1.4, smoke: 0.8, shake: 0.15 },
};

const cache = new Map<string, VfxProfile>();

export function profileFor(w: WeaponLike): VfxProfile {
  const key = `${w.key ?? ''}|${w.name}|${w.stats.name}|${w.stats.weaponClass}|${w.stats.fireMode}|${w.stats.pellets}|${w.prompt ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = buildProfile(w);
  cache.set(key, p);
  return p;
}

function buildProfile(w: WeaponLike): VfxProfile {
  const st = w.stats;
  const arch = archetypeOf(st);
  const tune = TUNED[norm(w.name)] ?? TUNED[norm(st.name)] ?? null;
  const element = tune?.element ?? elementOf(`${w.name} ${st.name} ${w.prompt ?? ''}`);
  const pal = PALETTES[element];
  const b = base(arch);
  const p: VfxProfile = {
    ...b,
    id: norm(w.name) || norm(st.name) || arch,
    name: w.name,
    archetype: arch,
    element,
    core: pal.core,
    glow: pal.glow,
    spark: pal.spark,
    smokeTint: pal.smoke,
    light: pal.light,
    decal: elementDecal(element, b.decal),
    decalTint: pal.glow,
    trail: elementTrail(element, b.trail),
    blast: elementBlast(element, b.blast),
  };
  if (element === 'frost' && p.projectile === 'orb') p.projectile = 'shard';
  if (element === 'ecto' && p.projectile === 'orb') p.projectile = 'skull';
  if (element === 'fire' && p.projectile === 'orb') p.projectile = 'flare';
  if (element === 'frost' && p.tracer === 'streak') p.tracer = 'frost';
  if (st.fireMode === 'hitscan' && st.pellets > 2 && p.tracer !== 'none' && p.tracer !== 'breath') p.tracer = 'pellet';
  if (st.fireMode === 'projectile') p.tracer = 'none';
  const dmg = st.damage * Math.max(1, st.pellets * 0.5);
  p.flashSize *= Math.min(1.5, Math.max(0.7, 0.75 + dmg / 120));
  if (st.rpm >= 700) {
    p.flashSize *= 0.85;
    p.smoke *= 0.6;
  }
  if (st.splashRadius > 0) {
    p.shake = Math.max(p.shake, 0.06);
    if (arch === 'shotgun' || arch === 'heavy') p.shockwave = true;
  }
  if (tune) Object.assign(p, tune);
  return p;
}

export function profileHex(p: VfxProfile): string {
  const c = p.glow;
  const m = Math.max(c[0], c[1], c[2], 1e-3);
  const h = (v: number) =>
    Math.round(Math.min(1, v / m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}
