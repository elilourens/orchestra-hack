import { h } from '../core/h.ts';
import { Scope } from '../core/signal.ts';
import { keyLabel } from '../core/settings.ts';
import type { UiContext } from '../context.ts';
import { button, icon } from '../components/kit.ts';
import type { HudState, KillFeedEntry } from '../game/types.ts';
import { hudPerf } from './hudPerf.ts';

const FEED_MAX = 5;
const FEED_LIFE_MS = 6000;
const DMG_SLOTS = 4;
const DMG_FADE_MS = 900;

type Band = 'hi' | 'mid' | 'lo';

export function hpBand(hp: number, max: number): Band {
  const p = max > 0 ? hp / max : 0;
  if (p > 0.6) return 'hi';
  if (p >= 0.3) return 'mid';
  return 'lo';
}

export function vignetteOpacity(hp: number, max: number): number {
  const p = max > 0 ? hp / max : 0;
  if (hp <= 0 || p >= 0.35) return 0;
  return Math.round(Math.min(1, (0.35 - p) / 0.35) * 0.85 * 100) / 100;
}

export function ammoState(ammo: number, mag: number): 'ok' | 'low' | 'empty' {
  if (ammo <= 0) return 'empty';
  if (mag > 0 && ammo / mag <= 0.25) return 'low';
  return 'ok';
}

class Writer {
  private readonly last = new Map<string, string>();
  text(key: string, el: Element, v: string): void {
    if (this.last.get(key) === v) return;
    this.last.set(key, v);
    el.textContent = v;
  }
  attr(key: string, el: HTMLElement, name: string, v: string | null): void {
    const tag = v ?? '\u0000';
    if (this.last.get(key) === tag) return;
    this.last.set(key, tag);
    if (v === null) el.removeAttribute(name);
    else el.setAttribute(name, v);
  }
  style(key: string, el: HTMLElement, prop: 'transform' | 'opacity', v: string): void {
    if (this.last.get(key) === v) return;
    this.last.set(key, v);
    el.style[prop] = v;
  }
  hidden(key: string, el: HTMLElement, v: boolean): void {
    const tag = v ? '1' : '0';
    if (this.last.get(key) === tag) return;
    this.last.set(key, tag);
    el.hidden = v;
  }
  reset(): void {
    this.last.clear();
  }
}

export interface HudOptions {
  onRangeLoadout: () => void;
  onRangeExit: () => void;
}

export class Hud {
  readonly el: HTMLElement;
  private readonly ctx: UiContext;
  private readonly scope = new Scope();
  private readonly w = new Writer();
  private raf = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private state: HudState;
  private deathVisible = false;
  private showFps = false;
  private kind: 'match' | 'range' = 'match';
  private hitAnim: Animation | null = null;
  private dmgSlot = 0;
  private readonly dmgAnims: (Animation | null)[] = [];
  private readonly feedTimers = new Set<ReturnType<typeof setTimeout>>();

  private readonly hpNum: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpBox: HTMLElement;
  private readonly stamBox: HTMLElement;
  private readonly stamFill: HTMLElement;
  private readonly ammoBox: HTMLElement;
  private readonly ammoMag: HTMLElement;
  private readonly ammoSize: HTMLElement;
  private readonly ammoReserve: HTMLElement;
  private readonly ammoHint: HTMLElement;
  private readonly weaponName: HTMLElement;
  private readonly reloadBox: HTMLElement;
  private readonly reloadFill: HTMLElement;
  private readonly waveBox: HTMLElement;
  private readonly waveNum: HTMLElement;
  private readonly waveLeft: HTMLElement;
  private readonly feed: HTMLElement;
  private readonly hit: HTMLElement;
  private readonly dmg: HTMLElement;
  private readonly wedges: HTMLElement[] = [];
  private readonly vignette: HTMLElement;
  private readonly interact: HTMLElement;
  private readonly interactKey: HTMLElement;
  private readonly interactLabel: HTMLElement;
  private readonly respawn: HTMLElement;
  private readonly respawnNum: HTMLElement;
  private readonly net: HTMLElement;
  private readonly modeBox: HTMLElement;
  private readonly cross: HTMLElement;
  readonly forgeSlot: HTMLElement;

  constructor(ctx: UiContext, o: HudOptions) {
    this.ctx = ctx;
    this.state = ctx.game.hud.get();

    this.vignette = h('div', { class: 'hud-vignette', testid: 'hud-vignette', 'aria-hidden': 'true' });

    this.cross = h(
      'div',
      { class: 'hud-cross', testid: 'hud-crosshair', 'aria-hidden': 'true' },
      h('span', { class: 'hud-cross-arm', 'data-arm': 'n' }),
      h('span', { class: 'hud-cross-arm', 'data-arm': 'e' }),
      h('span', { class: 'hud-cross-arm', 'data-arm': 's' }),
      h('span', { class: 'hud-cross-arm', 'data-arm': 'w' }),
      h('span', { class: 'hud-cross-dot' }),
    );
    this.hit = h(
      'div',
      { class: 'hud-hit', testid: 'hud-hitmarker', 'data-kind': 'body', 'aria-hidden': 'true' },
      h('span', { class: 'hud-hit-tick', 'data-t': 'a' }),
      h('span', { class: 'hud-hit-tick', 'data-t': 'b' }),
      h('span', { class: 'hud-hit-tick', 'data-t': 'c' }),
      h('span', { class: 'hud-hit-tick', 'data-t': 'd' }),
      h('span', { class: 'hud-hit-diamond' }),
      h('span', { class: 'hud-hit-ring' }),
    );
    this.dmg = h('div', { class: 'hud-dmg', testid: 'hud-damage-dir', 'aria-hidden': 'true' });
    for (let i = 0; i < DMG_SLOTS; i++) {
      const wdg = h('span', { class: 'hud-dmg-wedge' });
      this.wedges.push(wdg);
      this.dmgAnims.push(null);
      this.dmg.append(wdg);
    }

    this.hpNum = h('span', { class: 'hud-hp-num ui-num' }, '100');
    this.hpFill = h('span', { class: 'hud-bar-fill' });
    this.hpBox = h(
      'div',
      { class: 'hud-hp', testid: 'hud-hp', 'data-band': 'hi', role: 'group', 'aria-label': 'Health' },
      h('div', { class: 'hud-hp-row' }, icon('heart', 'hud-hp-icon'), this.hpNum),
      h('span', { class: 'hud-bar', 'aria-hidden': 'true' }, this.hpFill),
    );
    this.stamFill = h('span', { class: 'hud-bar-fill' });
    this.stamBox = h('div', { class: 'hud-stamina', testid: 'hud-stamina', 'aria-label': 'Stamina' }, icon('bolt', 'hud-stam-icon'), h('span', { class: 'hud-bar hud-bar-thin', 'aria-hidden': 'true' }, this.stamFill));

    this.weaponName = h('span', { class: 'hud-weapon ui-truncate' });
    this.ammoMag = h('span', { class: 'hud-ammo-mag ui-num' }, '0');
    this.ammoSize = h('span', { class: 'hud-ammo-size ui-num' }, '/ 0');
    this.ammoReserve = h('span', { class: 'hud-ammo-reserve ui-num' });
    this.ammoHint = h('span', { class: 'hud-ammo-hint' });
    this.reloadFill = h('span', { class: 'hud-bar-fill' });
    this.reloadBox = h('div', { class: 'hud-reload', testid: 'hud-reload', hidden: true }, h('span', { class: 'hud-reload-label' }, 'Reloading'), h('span', { class: 'hud-bar hud-bar-thin', 'aria-hidden': 'true' }, this.reloadFill));
    this.ammoBox = h(
      'div',
      { class: 'hud-ammo', testid: 'hud-ammo', 'data-state': 'ok', role: 'group', 'aria-label': 'Ammo' },
      this.weaponName,
      h('div', { class: 'hud-ammo-row' }, this.ammoMag, this.ammoSize, this.ammoReserve),
      this.ammoHint,
      this.reloadBox,
    );

    this.waveNum = h('span', { class: 'hud-wave-num ui-num' }, '1');
    this.waveLeft = h('span', { class: 'hud-wave-left' });
    this.waveBox = h('div', { class: 'hud-wave', testid: 'hud-wave', hidden: true }, h('span', { class: 'hud-wave-title ui-display' }, 'Wave ', this.waveNum), this.waveLeft);

    this.feed = h('ol', { class: 'hud-feed', testid: 'hud-killfeed', 'aria-label': 'Kill feed' });

    this.interactKey = h('span', { class: 'ui-kbd hud-interact-key' }, 'E');
    this.interactLabel = h('span', { class: 'hud-interact-label ui-truncate' });
    this.interact = h('div', { class: 'hud-interact', testid: 'hud-interact', hidden: true }, this.interactKey, this.interactLabel);

    this.respawnNum = h('span', { class: 'ui-num' }, '0');
    this.respawn = h('div', { class: 'hud-respawn', testid: 'hud-respawn', hidden: true }, 'Respawning in ', this.respawnNum);

    this.forgeSlot = h('div', { class: 'hud-forge-slot' });
    this.net = h('div', { class: 'hud-net ui-num', testid: 'hud-net', hidden: true });
    this.modeBox = h(
      'div',
      { class: 'hud-mode', testid: 'hud-mode', hidden: true },
      h('span', { class: 'ui-chip', 'data-tone': 'warn' }, icon('target'), 'Test range'),
      button({ label: 'Change weapon', icon: 'grid', size: 'sm', testid: 'range-loadout', cls: 'ui-interactive', onClick: () => o.onRangeLoadout() }),
      button({ label: 'Exit range', icon: 'door', size: 'sm', testid: 'range-exit', cls: 'ui-interactive', onClick: () => o.onRangeExit() }),
    );

    this.el = h(
      'div',
      { class: 'hud', testid: 'hud' },
      this.vignette,
      h('div', { class: 'hud-center' }, this.dmg, this.cross, this.hit),
      h('div', { class: 'hud-top' }, h('div', { class: 'hud-top-left' }, this.net, this.modeBox), this.waveBox, this.feed),
      this.respawn,
      this.interact,
      h('div', { class: 'hud-bottom' }, h('div', { class: 'hud-vitals' }, this.forgeSlot, this.hpBox, this.stamBox), this.ammoBox),
    );
  }

  attach(kind: 'match' | 'range'): void {
    this.kind = kind;
    this.w.reset();
    this.modeBox.hidden = kind !== 'range';
    this.scope.add(
      this.ctx.game.hud.subscribe(s => {
        this.state = s;
        this.schedule();
      }),
    );
    this.scope.add(
      this.ctx.settings.value.subscribe(s => {
        this.showFps = s.showFps;
        this.w.reset();
        this.schedule();
      }),
    );
    const onVfx = this.ctx.game.onVfx?.bind(this.ctx.game);
    if (onVfx) {
      this.scope.add(onVfx('weapon', d => this.tint(d.color, d.element)));
      this.scope.add(
        onVfx('hit', d => {
          if (d.local && d.element === 'none' && this.hit.dataset.element) this.untint();
        }),
      );
    }
    this.tickTimer = setInterval(() => {
      if (this.state.respawnAt !== null) this.schedule();
    }, 250);
  }

  private untint(): void {
    this.hit.style.removeProperty('--hit-tint');
    delete this.hit.dataset.element;
  }

  private tint(color: string, element: string): void {
    if (element === 'none') {
      this.untint();
      return;
    }
    if (!/^#[0-9a-f]{3,8}$/i.test(color)) return;
    if (this.hit.dataset.element === element && this.hit.style.getPropertyValue('--hit-tint') === color) return;
    this.hit.style.setProperty('--hit-tint', color);
    this.hit.dataset.element = element;
  }

  detach(): void {
    this.scope.dispose();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    for (const t of this.feedTimers) clearTimeout(t);
    this.feedTimers.clear();
    this.feed.replaceChildren();
    this.hitAnim?.cancel();
    for (const a of this.dmgAnims) a?.cancel();
  }

  setDeathVisible(v: boolean): void {
    this.deathVisible = v;
    this.el.toggleAttribute('data-dead', v);
    this.schedule();
  }

  private schedule(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.flush();
    });
  }

  flush(): void {
    const t0 = performance.now();
    const s = this.state;
    const w = this.w;
    const max = s.maxHp > 0 ? s.maxHp : 100;
    const hp = Math.max(0, Math.round(s.hp));
    w.text('hp', this.hpNum, String(hp));
    w.attr('band', this.hpBox, 'data-band', hpBand(s.hp, max));
    w.style('hpFill', this.hpFill, 'transform', `scaleX(${Math.max(0, Math.min(1, s.hp / max)).toFixed(3)})`);
    w.attr('hpAria', this.hpBox, 'aria-label', `Health ${hp}`);
    w.style('vig', this.vignette, 'opacity', String(vignetteOpacity(s.hp, max)));

    const stam = Math.max(0, Math.min(1, s.stamina));
    w.hidden('stamHidden', this.stamBox, stam >= 0.999 && !s.sprinting);
    w.style('stam', this.stamFill, 'transform', `scaleX(${stam.toFixed(3)})`);
    w.attr('stamLow', this.stamBox, 'data-low', stam < 0.2 ? '' : null);

    w.text('weapon', this.weaponName, s.weaponName);
    w.text('mag', this.ammoMag, String(Math.max(0, s.ammo)));
    w.text('magSize', this.ammoSize, `/ ${s.magSize}`);
    w.text('reserve', this.ammoReserve, s.reserve === null ? '∞' : String(s.reserve));
    const as = ammoState(s.ammo, s.magSize);
    w.attr('ammoState', this.ammoBox, 'data-state', s.reloading !== null ? 'reloading' : as);
    const reloadKey = keyLabel(this.ctx.settings.get().keys.reload);
    w.text('hint', this.ammoHint, as === 'empty' && s.reloading === null ? `Reload [${reloadKey}]` : '');
    w.hidden('hintHidden', this.ammoHint, !(as === 'empty' && s.reloading === null));
    w.hidden('reloadHidden', this.reloadBox, s.reloading === null);
    if (s.reloading !== null) w.style('reload', this.reloadFill, 'transform', `scaleX(${Math.max(0, Math.min(1, s.reloading)).toFixed(3)})`);

    w.hidden('waveHidden', this.waveBox, s.wave === null);
    if (s.wave !== null) {
      w.text('wave', this.waveNum, String(s.wave));
      const left = s.zombiesLeft ?? 0;
      w.text('left', this.waveLeft, `${left} ${left === 1 ? 'zombie' : 'zombies'} left`);
    }

    w.hidden('interactHidden', this.interact, s.interact === null || s.hp <= 0);
    if (s.interact) {
      w.text('ik', this.interactKey, keyLabel(s.interact.key));
      w.text('il', this.interactLabel, s.interact.label);
    }

    const showRespawn = s.respawnAt !== null && !this.deathVisible;
    w.hidden('respawnHidden', this.respawn, !showRespawn);
    if (s.respawnAt !== null) w.text('respawn', this.respawnNum, String(Math.max(0, Math.ceil((s.respawnAt - Date.now()) / 1000))));

    w.hidden('netHidden', this.net, !this.showFps);
    if (this.showFps) {
      w.text('net', this.net, `${Math.round(s.ping)} ms · ${Math.round(s.fps)} fps`);
      w.attr('netState', this.net, 'data-state', s.ping > 150 ? 'bad' : s.ping > 80 ? 'warn' : 'ok');
    }
    hudPerf.record(performance.now() - t0);
  }

  hitMarker(kind: 'body' | 'head' | 'kill'): void {
    this.hit.dataset.kind = kind;
    this.hitAnim?.cancel();
    const dur = kind === 'kill' ? 180 : kind === 'head' ? 160 : 120;
    const reduce = this.ctx.reducedMotion();
    const frames: Keyframe[] = reduce || kind === 'body' ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'translate(-50%, -50%) scale(1.25)' }, { opacity: 0, transform: 'translate(-50%, -50%) scale(1)' }];
    this.hitAnim = this.hit.animate(frames, { duration: dur, easing: 'ease-out', fill: 'forwards' });
  }

  damage(angle: number): void {
    const i = this.dmgSlot;
    this.dmgSlot = (this.dmgSlot + 1) % DMG_SLOTS;
    const wdg = this.wedges[i]!;
    wdg.style.transform = `rotate(${angle.toFixed(3)}rad)`;
    this.dmgAnims[i]?.cancel();
    this.dmgAnims[i] = wdg.animate([{ opacity: 0.95 }, { opacity: 0.95, offset: 0.25 }, { opacity: 0 }], { duration: DMG_FADE_MS, easing: 'ease-in', fill: 'forwards' });
  }

  killFeed(e: KillFeedEntry): void {
    const you = e.killerIsYou || e.victimIsYou;
    const row = h(
      'li',
      { class: 'hud-feed-row', 'data-you': you ? '' : undefined, 'data-zombie': e.victimIsZombie ? '' : undefined, 'aria-label': `${e.killer} killed ${e.victim} with ${e.weapon}${e.headshot ? ', headshot' : ''}` },
      h('span', { class: 'hud-feed-name ui-truncate', 'data-side': e.killerIsZombie ? 'zombie' : e.killerIsYou ? 'you' : 'other' }, e.killer),
      h('span', { class: 'hud-feed-weapon ui-truncate' }, e.weapon),
      e.headshot ? icon('head', 'hud-feed-icon hud-feed-head') : null,
      e.victimIsZombie ? icon('skull', 'hud-feed-icon hud-feed-skull') : null,
      h('span', { class: 'hud-feed-name ui-truncate', 'data-side': e.victimIsZombie ? 'zombie' : e.victimIsYou ? 'you' : 'other' }, e.victim),
    );
    this.feed.append(row);
    while (this.feed.children.length > FEED_MAX) this.feed.firstElementChild?.remove();
    const t = setTimeout(() => {
      this.feedTimers.delete(t);
      row.remove();
    }, FEED_LIFE_MS);
    this.feedTimers.add(t);
  }

  get mode(): 'match' | 'range' {
    return this.kind;
  }
}
