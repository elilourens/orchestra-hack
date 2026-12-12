import { Bus, Signal } from '../core/signal.ts';
import type { UiSettings } from '../core/settings.ts';
import type { EndOfMatch, OwnedWeapon, UiBridge } from '../bridge/types.ts';
import { BOT_NAMES } from '../bridge/mockData.ts';
import { EMPTY_HUD, type GameEvents, type GameHost, type HudState, type ScoreRow, type StartOptions } from './types.ts';

export class MockGame implements GameHost {
  readonly hud = new Signal<HudState>({ ...EMPTY_HUD });
  readonly scoreboard = new Signal<ScoreRow[]>([]);
  readonly events = new Bus<GameEvents>();
  readonly settings = new Signal<UiSettings | null>(null);
  private timer: ReturnType<typeof setInterval> | null = null;
  private opts: StartOptions | null = null;
  private paused = false;
  private startedAt = 0;
  private bridge: UiBridge;
  private autoplay: boolean;
  loadMs = 80;

  constructor(bridge: UiBridge, autoplay = true) {
    this.bridge = bridge;
    this.autoplay = autoplay;
  }

  setAutoplay(v: boolean): void {
    this.autoplay = v;
  }

  private weapon(): OwnedWeapon | null {
    const inv = this.bridge.inventory.get();
    const id = this.bridge.loadout.get().primary;
    return inv.weapons.find(w => w.id === id) ?? inv.weapons[0] ?? null;
  }

  async start(opts: StartOptions): Promise<void> {
    this.stop();
    this.opts = opts;
    this.startedAt = performance.now();
    const w = this.weapon();
    const zombies = opts.mode !== 'pvp' && opts.kind === 'match';
    this.hud.set({
      ...EMPTY_HUD,
      weaponName: w?.name ?? 'Corgi P9',
      ammo: w?.stats.magSize ?? 12,
      magSize: w?.stats.magSize ?? 12,
      reserve: opts.kind === 'range' ? null : (w?.stats.magSize ?? 12) * 4,
      wave: zombies ? 1 : null,
      zombiesLeft: zombies ? 12 : null,
      ping: 38,
      fps: 120,
    });
    const me = this.bridge.myName.get();
    const bots = opts.kind === 'range' ? [] : BOT_NAMES.slice(0, 4);
    this.scoreboard.set([
      { id: 'me', name: me, kills: 0, deaths: 0, zombieKills: 0, ping: 38, isYou: true, alive: true },
      ...bots.map((n, i) => ({ id: `bot${i}`, name: n, kills: i, deaths: 1, zombieKills: i * 3, ping: 40 + i * 17, isYou: false, alive: true })),
    ]);
    this.paused = false;
    this.timer = setInterval(() => this.tick(), 1000);
    const steps = 5;
    for (let i = 1; i <= steps; i++) {
      await new Promise(r => setTimeout(r, this.loadMs / steps));
      opts.onProgress?.(i / steps);
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.opts = null;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.events.emit('pointerLock', { locked: !paused });
  }

  respawn(): void {
    this.hud.set({ ...this.hud.get(), hp: this.hud.get().maxHp, respawnAt: null });
    this.scoreboard.update(rows => rows.map(r => (r.isYou ? { ...r, alive: true } : r)));
    this.events.emit('respawn', {});
  }

  applySettings(s: UiSettings): void {
    this.settings.set(s);
  }

  private tick(): void {
    if (!this.opts || this.paused || !this.autoplay) return;
    const t = (performance.now() - this.startedAt) / 1000;
    const hud = this.hud.get();
    if (hud.zombiesLeft !== null && hud.zombiesLeft > 0 && Math.floor(t) % 3 === 0) {
      this.zombieKilled(BOT_NAMES[Math.floor(t) % 4]!, false);
    }
    this.hud.set({ ...this.hud.get(), ping: 30 + Math.round(Math.abs(Math.sin(t)) * 20), fps: 110 + Math.round(Math.cos(t) * 10) });
  }

  fire(): void {
    const hud = this.hud.get();
    if (hud.reloading !== null || hud.hp <= 0) return;
    if (hud.ammo <= 0) {
      this.reload();
      return;
    }
    this.hud.set({ ...hud, ammo: hud.ammo - 1 });
    const roll = Math.random();
    this.events.emit('hit', { kind: roll < 0.15 ? 'head' : 'body' });
  }

  reload(): void {
    const hud = this.hud.get();
    if (hud.reloading !== null || hud.ammo === hud.magSize) return;
    const start = performance.now();
    const ms = this.weapon()?.stats.reloadMs ?? 1500;
    const step = () => {
      const p = Math.min(1, (performance.now() - start) / ms);
      const cur = this.hud.get();
      if (p >= 1) {
        const need = cur.magSize - cur.ammo;
        const take = cur.reserve === null ? need : Math.min(need, cur.reserve);
        this.hud.set({ ...cur, ammo: cur.ammo + take, reserve: cur.reserve === null ? null : cur.reserve - take, reloading: null });
        return;
      }
      this.hud.set({ ...cur, reloading: p });
      requestAnimationFrame(step);
    };
    step();
  }

  sprint(on: boolean): void {
    const hud = this.hud.get();
    this.hud.set({ ...hud, sprinting: on, stamina: on ? Math.max(0, hud.stamina - 0.25) : Math.min(1, hud.stamina + 0.25) });
  }

  damage(amount: number, angle: number): void {
    const hud = this.hud.get();
    if (hud.hp <= 0) return;
    const hp = Math.max(0, hud.hp - amount);
    this.hud.set({ ...hud, hp });
    this.events.emit('damage', { angle, amount });
    if (hp <= 0) this.die('Rotten Rex', true);
  }

  die(killer: string, zombie: boolean): void {
    const respawnMs = 3000;
    this.hud.set({ ...this.hud.get(), hp: 0, respawnAt: Date.now() + respawnMs });
    this.scoreboard.update(rows => rows.map(r => (r.isYou ? { ...r, deaths: r.deaths + 1, alive: false } : r)));
    this.events.emit('kill', { killer, victim: this.bridge.myName.get(), weapon: zombie ? 'Claws' : 'Barista AR', headshot: false, killerIsYou: false, victimIsYou: true, victimIsZombie: false, killerIsZombie: zombie });
    this.events.emit('death', { killer, killerIsZombie: zombie, weapon: zombie ? 'Claws' : 'Barista AR', headshot: false, respawnMs });
  }

  zombieKilled(by: string, you: boolean): void {
    const hud = this.hud.get();
    const left = Math.max(0, (hud.zombiesLeft ?? 0) - 1);
    this.hud.set({ ...hud, zombiesLeft: left });
    this.events.emit('kill', { killer: you ? this.bridge.myName.get() : by, victim: 'Shambler', weapon: you ? hud.weaponName : 'Biscuit SMG', headshot: Math.random() < 0.3, killerIsYou: you, victimIsYou: false, victimIsZombie: true, killerIsZombie: false });
    this.scoreboard.update(rows => rows.map(r => ((you ? r.isYou : r.name === by) ? { ...r, zombieKills: r.zombieKills + 1 } : r)));
    if (left === 0 && hud.wave !== null) {
      const wave = hud.wave + 1;
      const zombies = 8 + wave * 4;
      this.hud.set({ ...this.hud.get(), wave, zombiesLeft: zombies });
      this.events.emit('wave', { wave, zombies });
    }
  }

  setInteract(v: HudState['interact']): void {
    this.hud.set({ ...this.hud.get(), interact: v });
  }

  endMatch(outcome: EndOfMatch['outcome'] = 'survived'): EndOfMatch {
    const o = this.opts;
    const rows = this.scoreboard.get();
    const me = this.bridge.myName.get();
    const players = rows.map(r => ({ id: r.id, name: r.name, kills: r.kills + (r.isYou ? 3 : 0), deaths: r.deaths, zombieKills: r.zombieKills + (r.isYou ? 14 : 0), damage: 400 + r.kills * 120 + r.zombieKills * 45, bestWeapon: r.isYou ? this.hud.get().weaponName : 'Biscuit SMG', isYou: r.isYou }));
    const top = [...players].sort((a, b) => b.kills + b.zombieKills - (a.kills + a.zombieKills))[0];
    const end: EndOfMatch = {
      matchId: o?.matchId ?? 'local',
      mapId: o?.mapId ?? 'corgi-horror',
      mode: o?.mode ?? 'zombies',
      winner: outcome === 'overrun' ? null : top ? { name: top.name, isYou: top.name === me } : null,
      outcome,
      wavesSurvived: o?.mode === 'pvp' ? null : (this.hud.get().wave ?? 1),
      durationS: Math.round((performance.now() - this.startedAt) / 1000) + 420,
      players,
    };
    this.stop();
    this.bridge.lastMatch.set(end);
    this.events.emit('matchEnd', end);
    return end;
  }
}
