import type { WeaponClass } from '@oh/shared';
import type { Role } from '../geometry/mesh.ts';
import { type PromptTraits, rng, themeColors } from '../classify.ts';

interface TPart {
  id: string;
  part: string;
  parent?: string;
  at?: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: number;
  mirror?: boolean;
}

const BASES: Record<WeaponClass, TPart[][]> = {
  pistol: [
    [
      { id: 'body', part: 'q.body_pistol_2' },
      { id: 'barrel', part: 'q.barrel_pistol_1', parent: 'body', at: 'barrel' },
      { id: 'grip', part: 'q.grip_pistol_2', parent: 'body', at: 'grip' },
      { id: 'sight', part: 'q.sight_3', parent: 'body', at: 'sight' },
    ],
    [
      { id: 'body', part: 'q.body_pistol_1' },
      { id: 'barrel', part: 'q.barrel_pistol_1', parent: 'body', at: 'barrel', scale: 0.8 },
      { id: 'drum', part: 'p.revolver_drum', parent: 'body', at: 'mag', pos: [0, 0.03, 0] },
      { id: 'grip', part: 'p.revolver_grip', parent: 'body', at: 'grip', scale: 1.2 },
    ],
  ],
  smg: [
    [
      { id: 'body', part: 'q.body_smg_1' },
      { id: 'barrel', part: 'q.barrel_pistol_2', parent: 'body', at: 'barrel' },
      { id: 'grip', part: 'q.grip_pistol_2', parent: 'body', at: 'grip' },
      { id: 'mag', part: 'q.magazine_smg_1', parent: 'body', at: 'mag' },
      { id: 'stock', part: 'q.stock_smg_1', parent: 'body', at: 'stock' },
    ],
  ],
  rifle: [
    [
      { id: 'body', part: 'q.body_ar_1' },
      { id: 'barrel', part: 'q.barrel_ar_1', parent: 'body', at: 'barrel' },
      { id: 'grip', part: 'q.grip_pistol_2', parent: 'body', at: 'grip' },
      { id: 'mag', part: 'q.magazine_ar', parent: 'body', at: 'mag' },
      { id: 'stock', part: 'q.stock_ar_1', parent: 'body', at: 'stock' },
      { id: 'sight', part: 'q.sight_1', parent: 'body', at: 'sight' },
    ],
    [
      { id: 'body', part: 'q.body_ar_5' },
      { id: 'barrel', part: 'q.barrel_ar_3', parent: 'body', at: 'barrel' },
      { id: 'grip', part: 'q.grip_pistol_2', parent: 'body', at: 'grip' },
      { id: 'mag', part: 'q.magazine_ar', parent: 'body', at: 'mag' },
      { id: 'stock', part: 'q.stock_ar_4', parent: 'body', at: 'stock' },
      { id: 'sight', part: 'q.sight_2', parent: 'body', at: 'sight' },
    ],
  ],
  shotgun: [
    [
      { id: 'body', part: 'q.body_ar_3' },
      { id: 'barrel', part: 'q.barrel_sniper_2', parent: 'body', at: 'barrel', scale: 1.4 },
      { id: 'grip', part: 'q.grip_pistol_2', parent: 'body', at: 'grip' },
      { id: 'stock', part: 'q.stock_ar_6', parent: 'body', at: 'stock', scale: 1.3 },
      { id: 'pump', part: 'q.handguard_pistol_3', parent: 'barrel', at: 'bottom', pos: [0, 0.01, 0] },
    ],
  ],
  sniper: [
    [
      { id: 'body', part: 'q.body_sniper_2' },
      { id: 'barrel', part: 'q.barrel_sniper_1', parent: 'body', at: 'barrel' },
      { id: 'grip', part: 'q.grip_pistol_2', parent: 'body', at: 'grip' },
      { id: 'scope', part: 'q.scope_2', parent: 'body', at: 'sight' },
      { id: 'stock', part: 'q.stock_ar_1', parent: 'body', at: 'stock' },
      { id: 'mag', part: 'q.magazine_sniper_1', parent: 'body', at: 'mag' },
    ],
  ],
  launcher: [
    [
      { id: 'body', part: 'q.body_grenade_2' },
      { id: 'barrel', part: 'q.barrel_grenade_1', parent: 'body', at: 'barrel' },
      { id: 'grip', part: 'q.grip_grenade_1', parent: 'body', at: 'grip' },
      { id: 'stock', part: 'q.stock_grenade_1', parent: 'body', at: 'stock' },
      { id: 'sight', part: 'q.sight_3', parent: 'body', at: 'sight' },
    ],
  ],
};

const SPECIAL: { words: string[]; parts: TPart[] }[] = [
  {
    words: ['crossbow', 'bow'],
    parts: [
      { id: 'body', part: 'q.body_crossbow_1' },
      { id: 'grip', part: 'q.grip_pistol_2', parent: 'body', at: 'grip' },
      { id: 'stock', part: 'q.stock_ar_1', parent: 'body', at: 'stock' },
      { id: 'bolt', part: 'p.ice_bolt', parent: 'body', at: 'top', pos: [0, -0.01, -0.05] },
    ],
  },
  {
    words: ['minigun', 'gatling', 'chaingun'],
    parts: [
      { id: 'body', part: 'q.body_grenade_3' },
      { id: 'barrel', part: 'p.gatling_cluster', parent: 'body', at: 'barrel' },
      { id: 'grip', part: 'q.grip_pistol_2', parent: 'body', at: 'grip' },
      { id: 'mag', part: 'q.magazine_smg_1', parent: 'body', at: 'mag' },
    ],
  },
  {
    words: ['blunderbuss'],
    parts: [
      { id: 'body', part: 'q.body_ar_3' },
      { id: 'barrel', part: 'p.barrel_bell', parent: 'body', at: 'barrel', scale: 1.3 },
      { id: 'grip', part: 'p.revolver_grip', parent: 'body', at: 'grip', scale: 1.4 },
      { id: 'stock', part: 'q.stock_ar_6', parent: 'body', at: 'stock', scale: 1.3 },
    ],
  },
];

const THEME_DECOS: Record<string, TPart[]> = {
  steampunk: [
    { id: 'gear_l', part: 'p.gear_large', parent: 'body', at: 'left', scale: 0.7 },
    { id: 'gear_r', part: 'p.gear_small', parent: 'body', at: 'right' },
    { id: 'pipe', part: 'p.pipe_straight', parent: 'body', at: 'top', pos: [0, 0, -0.04], scale: 0.8 },
    { id: 'gauge', part: 'p.pressure_gauge', parent: 'body', at: 'top', pos: [0, 0, 0.06] },
  ],
  frost: [
    { id: 'ice_1', part: 'p.ice_crystal', parent: 'body', at: 'top', pos: [0, 0, -0.03] },
    { id: 'ice_2', part: 'p.ice_crystal', parent: 'body', at: 'left', scale: 0.7 },
    { id: 'shard', part: 'p.crystal_shard', parent: 'body', at: 'right' },
  ],
  fire: [
    { id: 'fins', part: 'p.heat_fins', parent: 'body', at: 'top' },
    { id: 'cell', part: 'p.power_cell', parent: 'body', at: 'left', scale: 0.8 },
  ],
  plasma: [
    { id: 'coil', part: 'p.energy_coil', parent: 'body', at: 'top', pos: [0, -0.01, -0.06] },
    { id: 'cells', part: 'p.power_cell_rack', parent: 'body', at: 'left', scale: 0.7 },
  ],
  beast: [
    { id: 'snout', part: 'p.croc_snout', parent: 'barrel', at: 'muzzle', scale: 0.8 },
    { id: 'teeth_l', part: 'p.teeth_row', parent: 'barrel', at: 'bottom', pos: [-0.01, 0, 0] },
    { id: 'teeth_r', part: 'p.teeth_row', parent: 'barrel', at: 'bottom', pos: [0.01, 0, 0] },
  ],
  bone: [
    { id: 'skull', part: 'p.bone_skull', parent: 'body', at: 'top', pos: [0, 0, 0.04] },
    { id: 'horn_l', part: 'p.horn', parent: 'body', at: 'left', scale: 0.6 },
    { id: 'spikes', part: 'p.spike_row', parent: 'body', at: 'top', pos: [0, 0, -0.06] },
  ],
  scrap: [
    { id: 'plate_l', part: 'p.scrap_plate', parent: 'body', at: 'left', scale: 0.8 },
    { id: 'nails', part: 'p.nails_bundle', parent: 'body', at: 'top', scale: 0.8 },
    { id: 'wrap', part: 'p.rope_wrap', parent: 'body', at: 'bottom', pos: [0, 0, -0.05] },
  ],
  wood: [{ id: 'wrap', part: 'p.rope_wrap', parent: 'body', at: 'bottom', pos: [0, 0, -0.05] }],
  gold: [{ id: 'gear_r', part: 'p.gear_small', parent: 'body', at: 'right', scale: 0.8 }],
  toxic: [{ id: 'cells', part: 'p.power_cell_rack', parent: 'body', at: 'left', scale: 0.7 }],
  wing: [
    { id: 'wing_l', part: 'p.wing_membrane', parent: 'body', at: 'left', scale: 0.7 },
    { id: 'wing_r', part: 'p.wing_membrane', parent: 'body', at: 'right', scale: 0.7 },
  ],
};

const CLASS_COLORS: Record<WeaponClass, Partial<Record<Role, string>>> = {
  pistol: { primary: '#4a4f58', secondary: '#1f2126', accent: '#c0752a' },
  smg: { primary: '#3d4a3a', secondary: '#1c1f1b', accent: '#d0a030' },
  rifle: { primary: '#5a5040', secondary: '#24221f', accent: '#b04a2a' },
  shotgun: { primary: '#6b4325', secondary: '#2b2420', accent: '#a07a3a' },
  sniper: { primary: '#3a4048', secondary: '#16181c', accent: '#5fb0d0' },
  launcher: { primary: '#556040', secondary: '#23261d', accent: '#e0a020' },
};

export function mockAssembly(traits: PromptTraits, name: string): Record<string, unknown> {
  const r = rng(traits.seed);
  const special = SPECIAL.find(s => s.words.some(w => traits.words.includes(w)));
  const variants = BASES[traits.weaponClass];
  const base = special ? special.parts : variants[Math.floor(r() * variants.length)]!;
  const parts: TPart[] = base.map(p => ({ ...p }));
  const ids = new Set(parts.map(p => p.id));
  const hasBarrel = ids.has('barrel');
  const themes = special?.words.includes('crossbow') ? traits.themes.filter(t => t !== 'wing') : traits.themes;
  for (const theme of themes.slice(0, 3)) {
    for (const d of THEME_DECOS[theme] ?? []) {
      if (ids.has(d.id)) continue;
      if (d.parent === 'barrel' && !hasBarrel) continue;
      parts.push({ ...d });
      ids.add(d.id);
    }
  }
  const colors: Partial<Record<Role, string>> = { ...CLASS_COLORS[traits.weaponClass], ...themeColors(traits.themes) };
  return {
    v: 1,
    kind: 'weapon',
    name,
    stats: { weaponClass: traits.weaponClass, fireMode: traits.fireMode, auto: traits.auto },
    colors,
    parts: parts.slice(0, 16),
    extras: [],
  };
}
