import { DEFAULT_MODE, isGameMode, type GameMode } from '@oh/shared';

export interface ClientConfig {
  stdbUrl: string;
  db: string;
  name: string;
  spawnHint: number;
  e2e: boolean;
  quality: 'low' | 'high';
  autoMap: string | null;
  forgeBase: string;
  fresh: boolean;
  scale: number | null;
  mode: GameMode;
}

function readInt(v: string | null, fallback: number): number {
  if (v === null) return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function readConfig(search: string): ClientConfig {
  const q = new URLSearchParams(search);
  const env = import.meta.env;
  const quality = q.get('quality') === 'low' ? 'low' : 'high';
  return {
    stdbUrl: q.get('stdb') ?? (env.VITE_STDB_URL as string | undefined) ?? 'ws://127.0.0.1:3000',
    db: q.get('db') ?? (env.VITE_STDB_DB as string | undefined) ?? 'orchestra-hack',
    name: (q.get('name') ?? '').slice(0, 24),
    spawnHint: readInt(q.get('spawn'), -1),
    e2e: q.get('e2e') === '1',
    quality,
    autoMap: q.get('map'),
    forgeBase: q.get('forge') ?? '',
    fresh: q.get('fresh') === '1',
    mode: isGameMode(q.get('mode')) ? (q.get('mode') as GameMode) : DEFAULT_MODE,
    scale: q.has('scale') ? Math.min(1, Math.max(0.25, Number(q.get('scale')) || 1)) : null,
  };
}
