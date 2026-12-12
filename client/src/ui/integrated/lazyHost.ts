import type { Net } from '../../net/net.ts';
import { Bus, Signal } from '../core/signal.ts';
import type { UiSettings } from '../core/settings.ts';
import { EMPTY_HUD, type GameEvents, type GameHost, type HudState, type ScoreRow, type StartOptions } from '../game/types.ts';
import type { IntegratedGame } from './gameHost.ts';

export interface LazyHostOptions {
  net: Net;
  canvas: HTMLCanvasElement;
  hudParent: HTMLElement;
  quality: 'low' | 'high';
  openRange?: () => void;
  onGame?: (host: IntegratedGame) => void;
}

export class LazyGameHost implements GameHost {
  readonly hud = new Signal<HudState>({ ...EMPTY_HUD });
  readonly scoreboard = new Signal<ScoreRow[]>([]);
  readonly events = new Bus<GameEvents>();
  private readonly opts: LazyHostOptions;
  private inner: IntegratedGame | null = null;
  private loading: Promise<IntegratedGame> | null = null;
  private settings: UiSettings | null = null;
  private slots: { primary: bigint | null; secondary: bigint | null } = { primary: null, secondary: null };

  constructor(opts: LazyHostOptions) {
    this.opts = opts;
  }

  get loaded(): IntegratedGame | null {
    return this.inner;
  }

  load(): Promise<IntegratedGame> {
    if (!this.loading) {
      this.loading = Promise.all([import('../../game/game.ts'), import('./gameHost.ts')]).then(([g, h]) => {
        const game = new g.Game(this.opts.canvas, this.opts.net, this.opts.hudParent, this.opts.quality);
        game.start();
        const host = new h.IntegratedGame(game, this.opts.net, { hud: this.hud, scoreboard: this.scoreboard, events: this.events });
        if (this.settings) host.applySettings(this.settings);
        host.setSlots(this.slots.primary, this.slots.secondary);
        this.inner = host;
        this.opts.onGame?.(host);
        return host;
      });
    }
    return this.loading;
  }

  async start(opts: StartOptions): Promise<void> {
    if (opts.kind === 'range' && this.opts.openRange) {
      this.opts.openRange();
      return new Promise<never>(() => undefined);
    }
    const host = await this.load();
    await host.start(opts);
  }

  stop(): void {
    this.inner?.stop();
  }

  setPaused(paused: boolean): void {
    this.inner?.setPaused(paused);
  }

  respawn(): void {
    this.inner?.respawn();
  }

  applySettings(s: UiSettings): void {
    this.settings = s;
    this.inner?.applySettings(s);
  }

  setSlots(primary: bigint | null, secondary: bigint | null): void {
    this.slots = { primary, secondary };
    this.inner?.setSlots(primary, secondary);
  }
}
