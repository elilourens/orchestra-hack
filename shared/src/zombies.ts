export const GAME_MODES = ['mixed', 'pvp', 'zombies'] as const;
export type GameMode = (typeof GAME_MODES)[number];
export const DEFAULT_MODE: GameMode = 'mixed';

export function isGameMode(v: unknown): v is GameMode {
  return typeof v === 'string' && (GAME_MODES as readonly string[]).includes(v);
}

export function modeHasZombies(m: string): boolean {
  return m === 'zombies' || m === 'mixed';
}

export function modeHasPvp(m: string): boolean {
  return m === 'pvp' || m === 'mixed';
}

export function matchKey(mapId: string, mode: string): string {
  return `${mapId}:${mode}`;
}

export const ZOMBIE_TICK_MS = 100;
export const ZOMBIE_RADIUS = 0.32;
export const ZOMBIE_SEPARATION = 0.85;
export const ZOMBIE_ATTACK_RANGE = 1.25;
export const ZOMBIE_ATTACK_COOLDOWN_MS = 1100;
export const ZOMBIE_ATTACK_WINDUP_MS = 350;
export const ZOMBIE_REPATH_MS = 900;
export const ZOMBIE_MAX_ALIVE = 28;
export const ZOMBIE_SPAWN_INTERVAL_MS = 450;
export const ZOMBIE_SPAWN_MIN_PLAYER_DIST = 5;
export const WAVE_FIRST_DELAY_MS = 2500;
export const WAVE_INTERMISSION_MS = 8000;
export const ZOMBIE_CORPSE_MS = 1800;

export const SCORE_PVP_KILL = 100;
export const SCORE_ZOMBIE_KILL = 25;
export const SCORE_ZOMBIE_HEADSHOT_BONUS = 10;
export const SCORE_WAVE_CLEAR = 50;

export const ZOMBIE_STATE_WALK = 0;
export const ZOMBIE_STATE_ATTACK = 1;
export const ZOMBIE_STATE_DEAD = 2;

export const WAVE_PHASE_IDLE = 0;
export const WAVE_PHASE_INTERMISSION = 1;
export const WAVE_PHASE_ACTIVE = 2;

export interface WaveSpec {
  wave: number;
  count: number;
  hp: number;
  speed: number;
  damage: number;
}

export function waveSpec(wave: number, players: number): WaveSpec {
  const w = Math.max(1, Math.floor(wave));
  const p = Math.max(1, Math.min(8, Math.floor(players)));
  const count = Math.min(80, Math.round((4 + 2.5 * (w - 1)) * (1 + 0.35 * (p - 1))));
  const hp = Math.round(70 * (1 + 0.15 * (w - 1)));
  const speed = Math.round(Math.min(3.9, 1.9 + 0.14 * (w - 1)) * 100) / 100;
  const damage = Math.round(Math.min(30, 10 + 1.5 * (w - 1)) * 10) / 10;
  return { wave: w, count, hp, speed, damage };
}
