import type { WeaponStats } from './weapon.ts';
import type { GeneratorId } from './protocol.ts';
import { sha256, utf8 } from './receipt.ts';

export interface CrateSpot {
  pos: [number, number, number];
  yaw: number;
  label: string;
}

export const CRATE_SPOTS: Readonly<Record<string, readonly CrateSpot[]>> = {
  'corgi-horror': [
    { pos: [-8.5, 0, 7.5], yaw: 0.6, label: 'Pup Park' },
    { pos: [6.5, 0, 16], yaw: -2.2, label: 'Big Archie' },
  ],
  'corgi-cafe': [
    { pos: [-8.5, 0, 8], yaw: 0.6, label: 'Pup Park' },
    { pos: [6, 0, 16.5], yaw: -2.2, label: 'Big Archie' },
  ],
};

export const CRATE_COST = 500;
export const CRATE_MAX_COST = 100_000;
export const CRATE_RANGE = 2.4;
export const CRATE_TAKE_RANGE = 3.2;
export const CRATE_MAX_DY = 1.6;
export const CRATE_COOLDOWN_MS = 12_000;
export const CRATE_MIN_ANIM_MS = 4_000;
export const CRATE_TAKE_WINDOW_MS = 12_000;
export const CRATE_FORGE_TIMEOUT_MS = 180_000;
export const CRATE_SINK_MS = 1_600;
export const CRATE_KEY = 'KeyE';

export const CRATE_PHASE_FORGING = 0;
export const CRATE_PHASE_READY = 1;
export const CRATE_PHASE_TAKEN = 2;
export const CRATE_PHASE_SUNK = 3;
export const CRATE_PHASE_FAILED = 4;

export function crateActive(phase: number): boolean {
  return phase === CRATE_PHASE_FORGING || phase === CRATE_PHASE_READY;
}

export const CRATE_STAGES = ['opening', 'concept', 'queued', 'in_progress', 'download', 'done'] as const;
export type CrateStage = (typeof CRATE_STAGES)[number];

export const CRATE_STAGE_LABEL: Readonly<Record<CrateStage, string>> = {
  opening: 'Prying the lid',
  concept: 'Painting a concept',
  queued: 'Queued at the forge',
  in_progress: 'Forging the mesh',
  download: 'Hauling it out of the fire',
  done: 'Forged',
};

export function isCrateStage(v: unknown): v is CrateStage {
  return typeof v === 'string' && (CRATE_STAGES as readonly string[]).includes(v);
}

export function crateStageIndex(s: string): number {
  return (CRATE_STAGES as readonly string[]).indexOf(s);
}

export const CRATE_CONCEPT_URL_RE = /^\/api\/forge\/crate\/concept\/[a-f0-9]{24}\.(png|jpg|webp)$/;

export function validCrateConceptUrl(u: string): boolean {
  return u === '' || CRATE_CONCEPT_URL_RE.test(u);
}

export const CRATE_SOURCES = ['pool', 'live', 'starter'] as const;
export type CrateSource = (typeof CRATE_SOURCES)[number];

interface Archetype {
  label: string;
  cls: WeaponStats['weaponClass'];
}

export const CRATE_ARCHETYPES: readonly Archetype[] = [
  { label: 'snub-nosed revolver', cls: 'pistol' },
  { label: 'flintlock hand cannon', cls: 'pistol' },
  { label: 'drum-fed submachine gun', cls: 'smg' },
  { label: 'boxy machine pistol', cls: 'smg' },
  { label: 'lever-action rifle', cls: 'rifle' },
  { label: 'bullpup assault rifle', cls: 'rifle' },
  { label: 'double-barrel shotgun', cls: 'shotgun' },
  { label: 'pump-action shotgun', cls: 'shotgun' },
  { label: 'long bolt-action sniper rifle', cls: 'sniper' },
  { label: 'scoped marksman rifle', cls: 'sniper' },
  { label: 'stubby grenade launcher', cls: 'launcher' },
  { label: 'bone-tube rocket launcher', cls: 'launcher' },
];

export const CRATE_MATERIALS: readonly string[] = [
  'bone-white porcelain',
  'rusted kennel iron',
  'wet black lacquer',
  'tarnished brass',
  'chewed rawhide and steel',
  'candle wax and pewter',
  'mossy gravestone',
  'stitched corgi-orange plush',
  'cracked bloodstone',
  'frosted glass and copper',
];

export const CRATE_THEMES: readonly string[] = [
  'from a haunted kennel',
  'salvaged from a flooded vet clinic',
  'used at a midnight dog show',
  'dug up in a corgi graveyard',
  'built by a ghostly groomer',
  'found in a butcher shop cellar',
  'blessed by a moonlit corgi cult',
  'left behind in an abandoned cafe',
];

export const CRATE_QUIRKS: readonly string[] = [
  'with a wagging tail for a stock',
  'with paw-print engravings',
  'with a brass bell collar on the barrel',
  'with glowing amber eyes in the sight',
  'with a tennis-ball drum magazine',
  'with a dangling bone-shaped name tag',
  'with chew marks along the grip',
  'with tiny corgi ears on the muzzle',
  'with a leash wrapped round the handle',
  'with stitched-shut button eyes',
];

export interface CratePrompt {
  seed: number;
  prompt: string;
  archetype: string;
  weaponClass: WeaponStats['weaponClass'];
  material: string;
  theme: string;
  quirk: string;
}

export function crateRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(r: () => number, list: readonly T[]): T {
  return list[Math.min(list.length - 1, Math.floor(r() * list.length))]!;
}

export function cratePrompt(seed: number): CratePrompt {
  const r = crateRng(seed);
  const a = pick(r, CRATE_ARCHETYPES);
  const material = pick(r, CRATE_MATERIALS);
  const theme = pick(r, CRATE_THEMES);
  const quirk = pick(r, CRATE_QUIRKS);
  return {
    seed: seed >>> 0,
    prompt: `${a.label} made of ${material}, ${theme}, ${quirk}`,
    archetype: a.label,
    weaponClass: a.cls,
    material,
    theme,
    quirk,
  };
}

export function crateCombinations(): number {
  return CRATE_ARCHETYPES.length * CRATE_MATERIALS.length * CRATE_THEMES.length * CRATE_QUIRKS.length;
}

export function isCratePrompt(p: string): boolean {
  if (typeof p !== 'string' || p.length > 400) return false;
  const a = CRATE_ARCHETYPES.find(x => p.startsWith(`${x.label} made of `));
  if (!a) return false;
  const rest = p.slice(a.label.length + ' made of '.length);
  const m = CRATE_MATERIALS.find(x => rest.startsWith(`${x}, `));
  if (!m) return false;
  const rest2 = rest.slice(m.length + 2);
  const th = CRATE_THEMES.find(x => rest2.startsWith(`${x}, `));
  if (!th) return false;
  return CRATE_QUIRKS.includes(rest2.slice(th.length + 2));
}

export function crateSeed(parts: readonly (string | number | bigint)[]): number {
  const h = sha256(utf8(parts.map(String).join('|')));
  return ((h[0]! << 24) | (h[1]! << 16) | (h[2]! << 8) | h[3]!) >>> 0;
}

export function cratePayload(useId: string | bigint, seed: number, prompt: string, statsJson: string): string {
  return ['crate', String(useId), String(seed >>> 0), prompt, statsJson].join('\n');
}

export interface CrateRequest {
  useId: string;
  seed: number;
  owner: string;
}

export interface CrateDelivery {
  useId: string;
  seed: number;
  prompt: string;
  stats: WeaponStats;
  statsJson: string;
  glbUrl: string;
  generator: GeneratorId;
  source: CrateSource;
  conceptUrl: string;
  costUsd: number;
  receipt: string;
}

export type CrateEvent =
  | { type: 'stage'; stage: CrateStage; message: string; etaMs?: number; conceptUrl?: string }
  | { type: 'done'; result: CrateDelivery }
  | { type: 'error'; message: string };

export interface CratePos {
  x: number;
  y: number;
  z: number;
}

export function crateSpot(mapId: string, idx: number): CrateSpot | undefined {
  const list = Object.prototype.hasOwnProperty.call(CRATE_SPOTS, mapId) ? CRATE_SPOTS[mapId] : undefined;
  return list && Number.isInteger(idx) && idx >= 0 ? list[idx] : undefined;
}

export function crateInRange(spot: CrateSpot, pos: CratePos, range: number): boolean {
  if (![pos.x, pos.y, pos.z].every(Number.isFinite)) return false;
  return Math.hypot(pos.x - spot.pos[0], pos.z - spot.pos[2]) <= range && Math.abs(pos.y - spot.pos[1]) <= CRATE_MAX_DY;
}

export interface CrateOpenCheck {
  inMatch: boolean;
  alive: boolean;
  spot: CrateSpot | undefined;
  pos: CratePos | null;
  busy: boolean;
  openerBusy: boolean;
  cooldownLeftMs: number;
  points: number;
  cost: number;
}

export function crateOpenError(c: CrateOpenCheck): string | null {
  if (!c.inMatch) return 'not in a match';
  if (!c.spot) return 'no crate there';
  if (!c.alive || !c.pos) return 'you are dead';
  if (!crateInRange(c.spot, c.pos, CRATE_RANGE)) return 'too far from the crate';
  if (c.busy) return 'the crate is already open';
  if (c.openerBusy) return 'you already have a crate open';
  if (c.cooldownLeftMs > 0) return `the crate is cooling down (${Math.ceil(c.cooldownLeftMs / 1000)}s)`;
  if (c.points < c.cost) return `need ${c.cost} points`;
  return null;
}

export interface CrateTakeCheck {
  isOpener: boolean;
  phase: number;
  nowMs: number;
  readyAtMs: number;
  expiresAtMs: number;
  alive: boolean;
  spot: CrateSpot | undefined;
  pos: CratePos | null;
}

export function crateTakeError(c: CrateTakeCheck): string | null {
  if (!c.isOpener) return 'not your crate';
  if (c.phase !== CRATE_PHASE_READY) return c.phase === CRATE_PHASE_FORGING ? 'still forging' : 'nothing to take';
  if (c.nowMs < c.readyAtMs) return 'still forging';
  if (c.nowMs > c.expiresAtMs) return 'the weapon sank back';
  if (!c.alive || !c.pos || !c.spot) return 'you are dead';
  if (!crateInRange(c.spot, c.pos, CRATE_TAKE_RANGE)) return 'too far from the crate';
  return null;
}

export function crateReadyAt(startedAtMs: number, deliveredAtMs: number): number {
  return Math.max(deliveredAtMs, startedAtMs + CRATE_MIN_ANIM_MS);
}

export function crateStageFromMessage(message: string, stage: string | undefined): CrateStage | null {
  const m = message.toLowerCase();
  if (stage === 'done' || m.startsWith('done')) return 'done';
  if (stage === 'optimize' || /fal (completed|download|postprocess)/.test(m)) return 'download';
  if (/fal in_progress/.test(m)) return 'in_progress';
  if (/fal (upload|queued)|generating with/.test(m)) return 'queued';
  if (stage === 'concept' || m.includes('concept')) return 'concept';
  return null;
}
