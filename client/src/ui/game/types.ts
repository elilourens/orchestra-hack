import type { Bus, Signal } from '../core/signal.ts';
import type { EndOfMatch, GameMode, MapId } from '../bridge/types.ts';
import type { UiSettings } from '../core/settings.ts';

export interface HudState {
  hp: number;
  maxHp: number;
  stamina: number;
  sprinting: boolean;
  weaponName: string;
  ammo: number;
  magSize: number;
  reserve: number | null;
  reloading: number | null;
  wave: number | null;
  zombiesLeft: number | null;
  interact: { key: string; label: string } | null;
  respawnAt: number | null;
  ping: number;
  fps: number;
}

export const EMPTY_HUD: HudState = {
  hp: 100,
  maxHp: 100,
  stamina: 1,
  sprinting: false,
  weaponName: '',
  ammo: 0,
  magSize: 0,
  reserve: null,
  reloading: null,
  wave: null,
  zombiesLeft: null,
  interact: null,
  respawnAt: null,
  ping: 0,
  fps: 0,
};

export interface KillFeedEntry {
  killer: string;
  victim: string;
  weapon: string;
  headshot: boolean;
  killerIsYou: boolean;
  victimIsYou: boolean;
  victimIsZombie: boolean;
  killerIsZombie: boolean;
}

export interface ScoreRow {
  id: string;
  name: string;
  kills: number;
  deaths: number;
  zombieKills: number;
  ping: number;
  isYou: boolean;
  alive: boolean;
}

export interface DeathInfo {
  killer: string;
  killerIsZombie: boolean;
  weapon: string;
  headshot: boolean;
  respawnMs: number;
}

export interface GameEvents extends Record<string, unknown> {
  hit: { kind: 'body' | 'head' | 'kill' };
  damage: { angle: number; amount: number };
  kill: KillFeedEntry;
  death: DeathInfo;
  respawn: Record<string, never>;
  matchEnd: EndOfMatch;
  wave: { wave: number; zombies: number };
  pointerLock: { locked: boolean };
}

export type VfxElement = string;

export interface VfxHit {
  target: 'zombie' | 'player' | 'world';
  zone: 'head' | 'body';
  killed: boolean;
  local: boolean;
  color: string;
  element: VfxElement;
}

export interface VfxWeapon {
  name: string;
  element: VfxElement;
  color: string;
  archetype: string;
}

export interface VfxEvents {
  hit: VfxHit;
  kill: VfxHit;
  weapon: VfxWeapon;
  explosion: unknown;
}

export interface StartOptions {
  kind: 'match' | 'range';
  matchId: string | null;
  mapId: MapId;
  mode: GameMode;
  onProgress?: (fraction: number) => void;
}

export interface GameHost {
  readonly hud: Signal<HudState>;
  readonly scoreboard: Signal<ScoreRow[]>;
  readonly events: Bus<GameEvents>;
  start(opts: StartOptions): Promise<void>;
  stop(): void;
  setPaused(paused: boolean): void;
  respawn(): void;
  applySettings(s: UiSettings): void;
  onVfx?<K extends keyof VfxEvents>(type: K, cb: (detail: VfxEvents[K]) => void): () => void;
}
