import type { ForgeEvent, GenerateResult, GeneratorId, GeneratorStatus, WeaponStats } from '@oh/shared';
import type { Signal } from '../core/signal.ts';

export type MapId = 'corgi-horror' | 'corgi-cafe';
export type GameMode = 'pvp' | 'zombies' | 'mixed';
export type ConnState = { kind: 'connecting' } | { kind: 'online' } | { kind: 'offline'; reason: string } | { kind: 'error'; reason: string };

export interface MapInfo {
  id: MapId;
  name: string;
  blurb: string;
  tone: 'horror' | 'glossy';
}

export interface ModeInfo {
  id: GameMode;
  name: string;
  blurb: string;
}

export const MAPS: readonly MapInfo[] = [
  { id: 'corgi-horror', name: 'Night Shift', blurb: 'The cafe after closing. Lights flicker, something scratches at the pantry door.', tone: 'horror' },
  { id: 'corgi-cafe', name: 'Corgi Cafe', blurb: 'The cafe in daylight. Bright, glossy, nowhere to hide.', tone: 'glossy' },
];

export const MODES: readonly ModeInfo[] = [
  { id: 'pvp', name: 'PvP', blurb: 'Everyone for themselves.' },
  { id: 'zombies', name: 'Zombies', blurb: 'Survive the waves together.' },
  { id: 'mixed', name: 'Mixed', blurb: 'Fight each other while the dead fight everyone.' },
];

export const DEFAULT_MAP: MapId = 'corgi-horror';
export const DEFAULT_MODE: GameMode = 'mixed';

export function mapInfo(id: string): MapInfo {
  return MAPS.find(m => m.id === id) ?? MAPS[0]!;
}

export function modeInfo(id: string): ModeInfo {
  return MODES.find(m => m.id === id) ?? MODES[0]!;
}

export interface MatchSummary {
  id: string;
  name: string;
  mapId: MapId;
  mode: GameMode;
  players: number;
  maxPlayers: number;
  state: 'open' | 'running' | 'ending';
}

export interface RoomMember {
  id: string;
  name: string;
  ready: boolean;
  isYou: boolean;
  isHost: boolean;
}

export interface RoomState {
  match: MatchSummary;
  members: RoomMember[];
  canStart: boolean;
}

export type ItemSource = 'starter' | 'forged';

export interface OwnedWeapon {
  id: string;
  name: string;
  stats: WeaponStats;
  glbUrl: string;
  source: ItemSource;
  prompt: string;
  generator: string;
}

export interface CharacterLook {
  fur: string;
  outfit: string;
  accent: string;
  eyes: string;
  hat: 'none' | 'hood' | 'cap' | 'crown' | 'horns';
  extra: 'none' | 'scarf' | 'cape' | 'backpack';
}

export interface OwnedCharacter {
  id: string;
  name: string;
  prompt: string;
  source: ItemSource;
  look: CharacterLook;
}

export type LoadoutSlot = 'primary' | 'secondary' | 'character';

export interface Loadout {
  primary: string | null;
  secondary: string | null;
  character: string | null;
}

export interface Inventory {
  weapons: OwnedWeapon[];
  characters: OwnedCharacter[];
}

export interface PromptCacheHit {
  by: string;
  uses: number;
  weaponId: string | null;
}

export interface ForgeRequest {
  prompt: string;
  generator?: GeneratorId;
  noCache?: boolean;
  owner?: string;
}

export interface ForgeHandlers {
  onEvent(ev: ForgeEvent): void;
}

export interface CharacterResult {
  id: string;
  prompt: string;
  name: string;
  look: CharacterLook;
  cached: boolean;
  mode: 'live' | 'mock';
}

export type CharacterEvent = { type: 'status'; message: string; stage?: string; image?: string } | { type: 'done'; result: CharacterResult } | { type: 'error'; message: string };

export interface EndPlayerStats {
  id: string;
  name: string;
  kills: number;
  deaths: number;
  zombieKills: number;
  damage: number;
  bestWeapon: string;
  isYou: boolean;
}

export interface EndOfMatch {
  matchId: string;
  mapId: MapId;
  mode: GameMode;
  winner: { name: string; isYou: boolean } | null;
  outcome: 'win' | 'loss' | 'survived' | 'overrun';
  wavesSurvived: number | null;
  durationS: number;
  players: EndPlayerStats[];
}

export interface Capabilities {
  matchList: 'live' | 'mock';
  createMatch: 'live' | 'mock';
  modes: 'live' | 'mock';
  ready: 'live' | 'mock';
  loadout: 'live' | 'mock';
  secondarySlot: 'live' | 'mock';
  characters: 'live' | 'mock';
  characterForge: 'live' | 'mock';
  forge: 'live' | 'mock';
  promptCache: 'live' | 'mock';
  endOfMatch: 'live' | 'mock';
  onlineCount: 'live' | 'mock';
}

export interface UiBridge {
  readonly kind: 'mock' | 'stdb';
  readonly caps: Capabilities;
  readonly connection: Signal<ConnState>;
  readonly myName: Signal<string>;
  readonly onlineCount: Signal<number>;
  readonly matches: Signal<MatchSummary[]>;
  readonly room: Signal<RoomState | null>;
  readonly inventory: Signal<Inventory>;
  readonly loadout: Signal<Loadout>;
  readonly lastMatch: Signal<EndOfMatch | null>;
  connect(): Promise<void>;
  setName(name: string): Promise<void>;
  quickPlay(mapId: MapId, mode: GameMode): Promise<MatchSummary>;
  createMatch(opts: { mapId: MapId; mode: GameMode; name: string; maxPlayers: number }): Promise<MatchSummary>;
  joinMatch(id: string): Promise<MatchSummary>;
  setReady(ready: boolean): Promise<void>;
  startMatch(): Promise<void>;
  leaveMatch(): Promise<void>;
  equip(slot: LoadoutSlot, id: string): Promise<void>;
  forgeHealth(): Promise<{ mock: boolean; generators: GeneratorStatus[] } | null>;
  forgeWeapon(req: ForgeRequest, handlers: ForgeHandlers, signal: AbortSignal): Promise<GenerateResult>;
  keepWeapon(result: GenerateResult): Promise<OwnedWeapon>;
  promptCache(prompt: string): Promise<PromptCacheHit | null>;
  forgeCharacter(prompt: string, onEvent: (ev: CharacterEvent) => void, signal: AbortSignal): Promise<CharacterResult>;
  keepCharacter(result: CharacterResult): Promise<OwnedCharacter>;
  assetUrl(path: string): string;
}
