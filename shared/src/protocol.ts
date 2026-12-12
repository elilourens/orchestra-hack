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

export type ForgeEvent =
  | { type: 'status'; message: string }
  | { type: 'done'; result: GenerateResult }
  | { type: 'error'; message: string };

export function isGeneratorId(v: unknown): v is GeneratorId {
  return typeof v === 'string' && (GENERATOR_IDS as readonly string[]).includes(v);
}

export function normalizePrompt(p: string): string {
  return p.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 400);
}
