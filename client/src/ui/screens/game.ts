import '../styles/hud.css';
import { h } from '../core/h.ts';
import { Scope } from '../core/signal.ts';
import type { NavParams, Screen, UiContext } from '../context.ts';
import type { EndOfMatch } from '../bridge/types.ts';
import type { HudState } from '../game/types.ts';
import { Hud } from './hud.ts';
import { DeathScreen, EndScreen, PauseMenu, Scoreboard } from './overlays.ts';
import { ForgeJob } from './forgeJob.ts';
import { HudForge } from './hudForge.ts';
import { PauseForge } from './pauseForge.ts';

interface MockControls {
  fire(): void;
  reload(): void;
  sprint(on: boolean): void;
}

function isMock(ctx: UiContext): MockControls | null {
  const g = ctx.game as unknown as Partial<MockControls>;
  if (ctx.bridge.kind !== 'mock' || typeof g.fire !== 'function' || typeof g.reload !== 'function' || typeof g.sprint !== 'function') return null;
  return g as MockControls;
}

function typingTarget(e: Event): boolean {
  const t = e.target;
  return t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
}

function wireMockInput(ctx: UiContext, catcher: HTMLElement, scope: Scope, blocked: () => boolean): void {
  const mock = isMock(ctx);
  if (!mock) {
    catcher.hidden = true;
    return;
  }
  catcher.hidden = false;
  const onDown = (e: MouseEvent) => {
    if (e.button === 0 && !blocked()) mock.fire();
  };
  catcher.addEventListener('mousedown', onDown);
  scope.add(() => catcher.removeEventListener('mousedown', onDown));
  scope.listen(window, 'keydown', e => {
    if (blocked() || typingTarget(e) || document.querySelector('dialog[open]')) return;
    const keys = ctx.settings.get().keys;
    if (e.code === keys.reload) mock.reload();
    else if (e.code === keys.sprint && !e.repeat) mock.sprint(true);
    else if (e.code === keys.interact && !e.repeat) {
      const it: HudState['interact'] = ctx.game.hud.get().interact;
      ctx.toast(it ? `${it.label}: done` : 'Nothing to use here');
    }
  });
  scope.listen(window, 'keyup', e => {
    if (e.code === ctx.settings.get().keys.sprint) mock.sprint(false);
  });
}

export function gameScreen(ctx: UiContext): Screen {
  let kind: 'match' | 'range' = 'match';
  let scope = new Scope();
  let leaving = false;
  let paused = false;
  let lastEnd: EndOfMatch | null = null;

  const leaveToMenu = async () => {
    leaving = true;
    job.reset();
    scoreboard.hide();
    death.hide();
    if (pause.isOpen()) pause.close();
    ctx.game.stop();
    try {
      await ctx.bridge.leaveMatch();
    } catch {
      ctx.toast('Left the match locally; the server did not confirm.', 'error');
    }
    ctx.go('landing');
  };

  const toLoadout = () => {
    if (pause.isOpen()) pause.close();
    ctx.go('loadout');
  };

  const hud = new Hud(ctx, {
    onRangeLoadout: toLoadout,
    onRangeExit: () => void leaveToMenu(),
  });
  const scoreboard = new Scoreboard(ctx);
  const job = new ForgeJob(ctx.bridge);
  const hudForge = new HudForge(ctx, job);
  hud.forgeSlot.append(hudForge.el);
  const pauseForge = new PauseForge(ctx, job, () => pause.close());
  const pause = new PauseMenu(ctx, {
    onLoadout: toLoadout,
    onLeave: () => void leaveToMenu(),
    onClosed: () => {
      setBehindInert(false);
      hudForge.setSuppressed(false);
      if (!leaving && ctx.current() === 'game' && !end.isOpen()) {
        paused = false;
        ctx.game.setPaused(false);
      }
    },
  }, pauseForge);
  const death = new DeathScreen(ctx, {
    onRespawn: () => ctx.game.respawn(),
    onLoadout: toLoadout,
    onForge: () => openPause(true),
    onLeave: () => void leaveToMenu(),
  });
  const end = new EndScreen(ctx, {
    onAgain: async e => {
      const m = await ctx.bridge.quickPlay(e.mapId, e.mode);
      end.hide();
      await ctx.playMatch(m.id);
    },
    onLoadout: () => {
      void ctx.bridge.leaveMatch().catch(() => undefined);
      ctx.go('landing');
      ctx.go('loadout');
    },
    onForge: () => {
      void ctx.bridge.leaveMatch().catch(() => undefined);
      ctx.go('landing');
      ctx.go('forge');
    },
    onMenu: () => {
      void ctx.bridge.leaveMatch().catch(() => undefined);
      ctx.go('landing');
    },
  });

  const setBehindInert = (v: boolean) => {
    hud.el.inert = v;
    death.el.inert = v;
  };

  const catcher = h('div', { class: 'hud-catcher ui-interactive', 'aria-hidden': 'true', hidden: true });
  const el = h('div', { class: 'ui-screen ui-game', testid: 'screen-game' }, catcher, hud.el, death.el, scoreboard.el, end.el);

  const openPause = (focusForge = false) => {
    if (end.isOpen() || ctx.current() !== 'game') return;
    if (pause.isOpen()) {
      if (focusForge) pauseForge.focusPrompt();
      return;
    }
    scoreboard.hide();
    setBehindInert(true);
    hudForge.setSuppressed(true);
    pause.open(null, focusForge);
    paused = true;
    ctx.game.setPaused(true);
  };
  hudForge.setOpenHandler(() => openPause(true));

  const showEnd = (e: EndOfMatch) => {
    if (lastEnd === e && end.isOpen()) return;
    lastEnd = e;
    scoreboard.hide();
    death.hide();
    hud.setDeathVisible(false);
    if (pause.isOpen()) pause.close();
    el.toggleAttribute('data-ended', true);
    end.show(e);
  };

  return {
    el,
    enter(params: NavParams) {
      scope.dispose();
      scope = new Scope();
      leaving = false;
      if (paused) {
        paused = false;
        ctx.game.setPaused(false);
      }
      if (params.kind) kind = params.kind;
      el.dataset.kind = kind;
      el.toggleAttribute('data-ended', false);
      end.hide();
      death.hide();
      scoreboard.hide();
      scoreboard.setRange(kind === 'range');
      pause.setRange(kind === 'range');
      hud.attach(kind);
      hud.setDeathVisible(false);
      const ev = ctx.game.events;
      scope.add(ev.on('hit', e => hud.hitMarker(e.kind)));
      scope.add(ev.on('damage', e => hud.damage(e.angle)));
      scope.add(ev.on('kill', e => hud.killFeed(e)));
      scope.add(
        ev.on('death', d => {
          if (end.isOpen()) return;
          hud.setDeathVisible(true);
          death.show(d);
        }),
      );
      scope.add(
        ev.on('respawn', () => {
          death.hide();
          hud.setDeathVisible(false);
        }),
      );
      scope.add(ev.on('matchEnd', e => showEnd(e)));
      scope.add(
        ev.on('wave', w => {
          ctx.toast(`Wave ${w.wave}: ${w.zombies} zombies incoming`);
        }),
      );
      scope.add(
        ev.on('pointerLock', p => {
          if (!p.locked) openPause();
        }),
      );
      scope.add(
        ctx.bridge.lastMatch.subscribe(m => {
          if (m) showEnd(m);
        }, false),
      );
      scope.add(() => hud.detach());
      scope.listen(window, 'keydown', e => {
        if (e.code !== ctx.settings.get().keys.scoreboard || typingTarget(e) || document.querySelector('dialog[open]') || end.isOpen()) return;
        e.preventDefault();
        scoreboard.show();
      });
      scope.listen(window, 'keyup', e => {
        if (e.code === ctx.settings.get().keys.scoreboard) {
          if (scoreboard.isOpen()) e.preventDefault();
          scoreboard.hide();
        }
      });
      scope.listen(window, 'blur', () => scoreboard.hide());
      scope.listen(window, 'keydown', e => {
        if (e.code !== ctx.settings.get().keys.forge || e.repeat || typingTarget(e) || end.isOpen() || pause.isOpen() || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        if (hudForge.wantsKey()) hudForge.act();
        else openPause(true);
      });
      wireMockInput(ctx, catcher, scope, () => death.isOpen() || end.isOpen() || pause.isOpen());
    },
    leave() {
      scope.dispose();
      hudForge.setSuppressed(false);
      setBehindInert(false);
      scoreboard.hide();
      death.hide();
      end.hide();
      if (pause.isOpen()) pause.close();
      hud.setDeathVisible(false);
    },
    onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return false;
      if (end.isOpen()) return true;
      if (pause.isOpen()) pause.close();
      else openPause();
      return true;
    },
  };
}
