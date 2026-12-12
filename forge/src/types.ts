import type { AssetKind, FitReport, ForgeStage, GeneratorId, GeneratorStatus, WeaponAttach } from '@oh/shared';
import type { ForgeEnv } from './env.ts';

export interface ConceptImage {
  mime: string;
  data: Uint8Array;
  provider: 'openai' | 'fal' | 'mock';
  model: string;
  costUsd: number;
}

export interface CostEntry {
  generator: string;
  model: string;
  mode: 'live' | 'mock';
  usd: number;
  ms: number;
  tokensIn: number;
  tokensOut: number;
  cached: boolean;
  ok: boolean;
  note?: string;
}

export interface CostLog {
  record(entry: CostEntry): void;
}

export interface GeneratorContext {
  mock: boolean;
  env: ForgeEnv;
  log: (msg: string) => void;
  signal: AbortSignal;
  concept: ConceptImage | null;
  costs: CostLog;
  kind?: AssetKind;
  stage?: (stage: ForgeStage, message: string, round?: number) => void;
}

export interface GeneratedWeapon {
  glb: Uint8Array;
  rawStats: unknown;
  tris: number;
  attach: WeaponAttach;
  fit: FitReport | null;
  mode: 'live' | 'mock';
  costUsd: number;
  conceptUsed: boolean;
  name?: string;
  height?: number;
  sockets?: Record<string, [number, number, number]>;
}

export type ConceptNeed = 'required' | 'optional' | 'none';

export interface WeaponGenerator {
  id: GeneratorId;
  concept: ConceptNeed;
  kinds?: readonly AssetKind[];
  cacheVariant?(env: ForgeEnv, kind: AssetKind): string;
  status(env: ForgeEnv, mock: boolean, kind?: AssetKind): GeneratorStatus;
  generate(prompt: string, ctx: GeneratorContext): Promise<GeneratedWeapon>;
}
