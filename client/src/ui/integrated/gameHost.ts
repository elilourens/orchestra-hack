import { HIT_ZONE_HEAD, MAX_HP } from '@oh/shared';
import type { Game } from '../../game/game.ts';
import type { HitView, Net } from '../../net/net.ts';
import { Bus, Signal } from '../core/signal.ts';
import type { UiSettings } from '../core/settings.ts';
import { EMPTY_HUD, type GameEvents, type GameHost, type HudState, type ScoreRow, type StartOptions } from '../game/types.ts';

function sameHud(a: HudState, b: HudState): boolean {
  return (
    a.hp === b.hp &&
    a.maxHp === b.maxHp &&
    a.stamina === b.stamina &&
    a.sprinting === b.sprinting &&
    a.weaponName === b.weaponName &&
    a.ammo === b.ammo &&
    a.magSize === b.magSize &&
    a.reserve === b.reserve &&
    a.reloading === b.reloading &&
    a.wave === b.wave &&
    a.zombiesLeft === b.zombiesLeft &&
    a.interact === b.interact &&
    a.respawnAt === b.respawnAt &&
    a.ping === b.ping &&
    a.fps === b.fps
  );
}

export class IntegratedGame implements GameHost {
  readonly hud = new Signal<HudState>({ ...EMPTY_HUD });
  readonly scoreboard = new Signal<ScoreRow[]>([]);
  readonly events = new Bus<GameEvents>();
  private readonly game: Game;
  private readonly net: Net;
  private running = false;
  private raf = 0;
  private wasAlive = true;
  private reloadStart = 0;
  private lastBoard = 0;
  private lastKiller: { name: string; weapon: string; headshot: boolean } | null = null;
  private settings: UiSettings | null = null;
  private onLock = () => {
    if (!this.running) return;
    this.events.emit('pointerLock', { locked: document.pointerLockElement === this.game.canvas });
  };

  private readonly openRange: (() => void) | null;

  constructor(game: Game, net: Net, openRange: (() => void) | null = null) {
    this.game = game;
    this.net = net;
    this.openRange = openRange;
    net.onHit(h => this.onHit(h));
    document.addEventListener('pointerlockchange', this.onLock);
  }

  private nameOf(id: string): string {
    return this.net.players.get(id)?.name ?? id.slice(-4);
  }

  private angleTo(id: string): number {
    const other = this.game.remoteStates().find(r => r.id === id);
    if (!other) return 0;
    const dx = other.pos.x - this.game.move.pos.x;
    const dz = other.pos.z - this.game.move.pos.z;
    const yaw = this.game.move.yaw;
    const fwd = -Math.sin(yaw) * dx - Math.cos(yaw) * dz;
    const right = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
    return Math.atan2(right, fwd);
  }

  private onHit(h: HitView): void {
    if (!this.running) return;
    const me = this.net.localId;
    const weapon = this.net.weapon(h.weaponId)?.name ?? 'weapon';
    if (h.attacker === me && h.victim !== me) this.events.emit('hit', { kind: h.killed ? 'kill' : h.zone === HIT_ZONE_HEAD ? 'head' : 'body' });
    if (h.victim === me) {
      this.events.emit('damage', { angle: this.angleTo(h.attacker), amount: h.damage });
      if (h.killed) this.lastKiller = { name: h.attacker === me ? 'yourself' : this.nameOf(h.attacker), weapon, headshot: h.zone === HIT_ZONE_HEAD };
    }
    if (h.killed) {
      this.events.emit('kill', {
        killer: h.attacker === h.victim ? 'world' : this.nameOf(h.attacker),
        victim: this.nameOf(h.victim),
        weapon,
        headshot: h.zone === HIT_ZONE_HEAD,
        killerIsYou: h.attacker === me,
        victimIsYou: h.victim === me,
        victimIsZombie: false,
        killerIsZombie: false,
      });
    }
  }

  private poll = () => {
    this.raf = requestAnimationFrame(this.poll);
    const me = this.net.me;
    const g = this.game;
    const reloading = g.reloading;
    if (reloading && !this.reloadStart) this.reloadStart = performance.now();
    if (!reloading) this.reloadStart = 0;
    const respawnAt = me && !me.alive && me.matchId !== 0 ? Date.now() + Math.max(0, me.respawnAtMs - this.net.clock.toServer(performance.now())) : null;
    const next: HudState = {
      hp: me ? (me.alive ? Math.round(me.hp) : 0) : MAX_HP,
      maxHp: MAX_HP,
      stamina: 1,
      sprinting: g.keys.has('ShiftLeft') || g.keys.has('ShiftRight'),
      weaponName: (me ? this.net.weapon(me.weaponId)?.name : undefined) ?? g.stats.name,
      ammo: g.ammo,
      magSize: g.stats.magSize,
      reserve: null,
      reloading: reloading ? Math.min(1, Math.round(((performance.now() - this.reloadStart) / g.stats.reloadMs) * 20) / 20) : null,
      wave: null,
      zombiesLeft: null,
      interact: null,
      respawnAt: respawnAt === null ? null : Math.round(respawnAt / 100) * 100,
      ping: Math.round(this.net.rtt),
      fps: g.fps,
    };
    if (!sameHud(next, this.hud.get())) this.hud.set(next);
    if (me) {
      if (this.wasAlive && !me.alive && me.matchId !== 0) {
        const k = this.lastKiller;
        this.events.emit('death', { killer: k?.name ?? 'the dark', killerIsZombie: false, weapon: k?.weapon ?? 'unknown', headshot: k?.headshot ?? false, respawnMs: Math.max(0, (respawnAt ?? Date.now()) - Date.now()) });
      }
      if (!this.wasAlive && me.alive) {
        this.lastKiller = null;
        this.events.emit('respawn', {});
      }
      this.wasAlive = me.alive;
    }
    const now = performance.now();
    if (now - this.lastBoard > 250) {
      this.lastBoard = now;
      const rtt = Math.round(this.net.rtt);
      this.scoreboard.set(this.net.matchPlayers().map(p => ({ id: p.id, name: p.name, kills: p.kills, deaths: p.deaths, zombieKills: 0, ping: p.id === this.net.localId ? rtt : 0, isYou: p.id === this.net.localId, alive: p.alive })));
    }
  };

  async start(opts: StartOptions): Promise<void> {
    if (opts.kind === 'range' && this.openRange) {
      this.openRange();
      return new Promise<never>(() => undefined);
    }
    await this.game.enter(opts.mapId, -1, opts.onProgress);
    if (this.settings) this.applySettings(this.settings);
    this.running = true;
    this.wasAlive = true;
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.poll);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (document.pointerLockElement) document.exitPointerLock();
    void this.net.leaveMatch().catch(() => undefined);
  }

  setPaused(paused: boolean): void {
    if (paused) {
      if (document.pointerLockElement) document.exitPointerLock();
      return;
    }
    try {
      const r = this.game.canvas.requestPointerLock() as unknown;
      if (r instanceof Promise) r.catch(() => undefined);
    } catch {
      return;
    }
  }

  respawn(): void {
    this.setPaused(false);
  }

  applySettings(s: UiSettings): void {
    this.settings = s;
    const cam = this.game.camera;
    cam.fov = s.fov;
    cam.updateProjectionMatrix();
  }
}
