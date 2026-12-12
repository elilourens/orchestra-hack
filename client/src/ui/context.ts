import type { UiBridge, GameMode, MapId } from './bridge/types.ts';
import type { GameHost } from './game/types.ts';
import type { SettingsStore } from './core/settings.ts';
import type { Signal } from './core/signal.ts';

export type ScreenId = 'landing' | 'lobby' | 'room' | 'forge' | 'character' | 'loadout' | 'game' | 'error';

export interface NavParams {
  matchId?: string;
  kind?: 'match' | 'range';
  from?: ScreenId;
  prompt?: string;
  autostart?: boolean;
  tab?: 'weapons' | 'characters';
  replace?: boolean;
  focus?: 'kind';
}

export interface Screen {
  el: HTMLElement;
  enter?(params: NavParams): void;
  leave?(): void;
  onKey?(e: KeyboardEvent): boolean;
}

export interface Selection {
  mapId: MapId;
  mode: GameMode;
}

export interface UiContext {
  bridge: UiBridge;
  game: GameHost;
  settings: SettingsStore;
  selection: Signal<Selection>;
  root: HTMLElement;
  layer: HTMLElement;
  go(screen: ScreenId, params?: NavParams): void;
  back(): void;
  current(): ScreenId;
  toast(message: string, tone?: 'info' | 'ok' | 'error'): void;
  openSettings(origin?: Element | null): void;
  playMatch(matchId: string | null): Promise<void>;
  enterRange(): Promise<void>;
  reducedMotion(): boolean;
}
