import { BODY_RADIUS, EYE_STAND, HEAD_RADIUS, STAND_HEIGHT } from './constants.ts';
import type { WeaponStats } from './weapon.ts';

export const GENERATOR_IDS = ['kit', 'bpy', 'img3d-fal', 'primitives'] as const;
export type GeneratorId = (typeof GENERATOR_IDS)[number];
export const DEFAULT_GENERATOR: GeneratorId = 'kit';
export const TRI_BUDGET_MIN = 5000;
export const TRI_BUDGET_MAX = 10000;

export interface GeneratorStatus {
  id: GeneratorId;
  available: boolean;
  mode: 'live' | 'mock' | 'off';
  reason: string;
}

export interface ForgeHealth {
  ok: true;
  mock: boolean;
  defaultGenerator: GeneratorId;
  generators: GeneratorStatus[];
}

export interface GenerateRequest {
  prompt: string;
  generator?: GeneratorId;
  concept?: boolean;
  noCache?: boolean;
}

export interface FitIssue {
  code: 'floating' | 'snapped' | 'buried' | 'grip' | 'muzzle' | 'bounds' | 'scale' | 'tris' | 'orphan';
  part?: string;
  detail: string;
}

export interface FitReport {
  ok: boolean;
  issues: FitIssue[];
  snapped: number;
  tris: number;
  size: [number, number, number];
}

export interface WeaponAttach {
  grip: [number, number, number];
  muzzle: [number, number, number];
}

export interface GenerateResult {
  id: string;
  prompt: string;
  generator: GeneratorId;
  requestedGenerator: GeneratorId;
  fallbackFrom: GeneratorId[];
  mode: 'live' | 'mock';
  cached: boolean;
  stats: WeaponStats;
  glbUrl: string;
  statsUrl: string;
  tris: number;
  attach: WeaponAttach;
  fit: FitReport | null;
  conceptUsed: boolean;
  costUsd: number;
  ms: number;
}

export const FORGE_STAGES = ['accepted', 'cache', 'concept', 'script', 'blender', 'checks', 'render', 'judge', 'revise', 'optimize', 'fallback', 'done'] as const;
export type ForgeStage = (typeof FORGE_STAGES)[number];

export interface ForgeStatusEvent {
  type: 'status';
  message: string;
  stage?: ForgeStage;
  round?: number;
  generator?: GeneratorId;
}

export type ForgeEventOf<R> = ForgeStatusEvent | { type: 'done'; result: R } | { type: 'error'; message: string };
export type ForgeEvent = ForgeEventOf<GenerateResult>;
export type CharacterEvent = ForgeEventOf<CharacterResult>;

export const ASSET_KINDS = ['weapon', 'character'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const CHARACTER_GENERATOR_IDS = ['bpy', 'primitives'] as const satisfies readonly GeneratorId[];
export const CHARACTER_TRI_MAX = 10000;

export interface CharacterHitbox {
  shape: 'capsule+sphere';
  radius: number;
  height: number;
  headRadius: number;
  headCenterY: number;
}

export const CHARACTER_HITBOX: CharacterHitbox = {
  shape: 'capsule+sphere',
  radius: BODY_RADIUS,
  height: STAND_HEIGHT,
  headRadius: HEAD_RADIUS,
  headCenterY: EYE_STAND - 0.02,
};

export interface CharacterRequest {
  prompt: string;
  generator?: GeneratorId;
  noCache?: boolean;
}

export interface CharacterResult {
  kind: 'character';
  id: string;
  prompt: string;
  name: string;
  generator: GeneratorId;
  requestedGenerator: GeneratorId;
  fallbackFrom: GeneratorId[];
  mode: 'live' | 'mock';
  cached: boolean;
  glbUrl: string;
  metaUrl: string;
  tris: number;
  height: number;
  hitbox: CharacterHitbox;
  sockets: Record<string, [number, number, number]>;
  costUsd: number;
  ms: number;
}

export interface StarterAsset {
  slug: string;
  kind: AssetKind;
  name: string;
  prompt: string;
  generator: GeneratorId;
  glbUrl: string;
  tris: number;
  bytes: number;
  stats: WeaponStats | null;
  attach: WeaponAttach | null;
  credit: string;
}

export interface StarterIndex {
  weapons: StarterAsset[];
  characters: StarterAsset[];
}

export function isGeneratorId(v: unknown): v is GeneratorId {
  return typeof v === 'string' && (GENERATOR_IDS as readonly string[]).includes(v);
}

export function normalizePrompt(p: string): string {
  return p.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 400);
}
