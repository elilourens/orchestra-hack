import './styles/tokens.css';
import './styles/fonts.css';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';
import './styles/vault.css';
import { h } from './core/h.ts';
import { Scope, Signal } from './core/signal.ts';
import { prefersReducedMotion, SettingsStore } from './core/settings.ts';
import { DEFAULT_MAP, DEFAULT_MODE, mapInfo, modeInfo, type UiBridge } from './bridge/types.ts';
import type { GameHost, StartOptions } from './game/types.ts';
import type { NavParams, Screen, ScreenId, Selection, UiContext } from './context.ts';
import { alertBox } from './components/kit.ts';
import { createMenuScene, type MenuScene } from './three/menuScene.ts';
import { createSettingsDialog } from './screens/settings.ts';
import { landingScreen } from './screens/landing.ts';
import { lobbyScreen, roomScreen } from './screens/lobby.ts';
import { forgeScreen } from './screens/forge.ts';
import { characterScreen } from './screens/character.ts';
import { loadoutScreen } from './screens/loadout.ts';
import { gameScreen } from './screens/game.ts';
import { errorScreen } from './screens/error.ts';
import { installTestHook } from './testhook.ts';

export interface MountOptions {
  bridge: UiBridge;
  game: GameHost;
  settings?: SettingsStore;
  initial?: ScreenId;
}

export interface UiApp {
  ctx: UiContext;
  destroy(): void;
}

const FACTORIES: Record<ScreenId, (ctx: UiContext) => Screen> = {
  landing: landingScreen,
  lobby: lobbyScreen,
  room: roomScreen,
  forge: forgeScreen,
  character: characterScreen,
  loadout: loadoutScreen,
  game: gameScreen,
  error: errorScreen,
};

const SELECTION_KEY = 'corgiwars.selection';

function loadSelection(): Selection {
  try {
    const raw = JSON.parse(localStorage.getItem(SELECTION_KEY) ?? 'null') as Partial<Selection> | null;
    const mapId = raw?.mapId === 'corgi-cafe' || raw?.mapId === 'corgi-horror' ? raw.mapId : DEFAULT_MAP;
    const mode = raw?.mode === 'pvp' || raw?.mode === 'zombies' || raw?.mode === 'mixed' ? raw.mode : DEFAULT_MODE;
    return { mapId, mode };
  } catch {
    return { mapId: DEFAULT_MAP, mode: DEFAULT_MODE };
  }
}

export function mountUi(host: HTMLElement, o: MountOptions): UiApp {
  const scope = new Scope();
  const settings = o.settings ?? new SettingsStore();
  const layer = h('main', { class: 'ui-layer', id: 'ui-main' });
  const toasts = h('div', { class: 'ui-toasts', popover: 'manual', role: 'status', 'aria-live': 'polite', testid: 'toasts' });
  const banner = h('div', { class: 'ui-banner', hidden: true, testid: 'conn-banner' });
  const loadingTitle = h('p', { class: 'ui-display ui-loading-title' });
  const loadingSub = h('p', { class: 'ui-dim' });
  const loadingFill = h('span', { class: 'ui-loading-fill' });
  const loadingBar = h('span', { class: 'ui-loading-bar', role: 'progressbar', 'aria-label': 'Loading', 'aria-valuemin': '0', 'aria-valuemax': '100' }, loadingFill);
  const loading = h('div', { class: 'ui-loading', hidden: true, testid: 'loading', role: 'status', 'aria-live': 'polite' }, h('div', { class: 'ui-loading-box' }, loadingTitle, loadingSub, loadingBar));
  const backdrop = h('div', { class: 'ui-backdrop', 'aria-hidden': 'true' });
  const root = h('div', { class: 'ui-root', 'data-layer': 'menu', testid: 'ui-root' }, backdrop, layer, loading, banner, toasts);
  host.append(root);
  const menuScene: MenuScene | null = new URLSearchParams(location.search).get('bg') === '0' || typeof ResizeObserver === 'undefined' ? null : createMenuScene();
  if (menuScene) {
    backdrop.append(menuScene.el, h('div', { class: 'ui-menu-scene-veil' }), h('div', { class: 'ui-menu-scene-grain' }));
    scope.add(() => menuScene.dispose());
  }
  const SCENE_SCREENS: ReadonlySet<ScreenId> = new Set(['landing', 'lobby', 'room']);
  const bannerSize = new ResizeObserver(() => {
    root.style.setProperty('--banner-h', `${Math.ceil(banner.getBoundingClientRect().height)}px`);
  });
  bannerSize.observe(banner);

  const selection = new Signal<Selection>(loadSelection());
  if (menuScene) scope.add(selection.subscribe(s => menuScene.setMap(s.mapId)));
  scope.add(
    selection.subscribe(s => {
      try {
        localStorage.setItem(SELECTION_KEY, JSON.stringify(s));
      } catch {
        return;
      }
    }, false),
  );

  const screens = new Map<ScreenId, Screen>();
  const history: ScreenId[] = [];
  let current: ScreenId | null = null;
  let settingsDialog: ReturnType<typeof createSettingsDialog> | null = null;

  const applyMotion = () => {
    root.dataset.motion = prefersReducedMotion(settings.get()) ? 'reduce' : 'full';
    menuScene?.setReduced(root.dataset.motion === 'reduce');
  };
  scope.add(
    settings.value.subscribe(s => {
      applyMotion();
      o.game.applySettings(s);
    }),
  );
  if (typeof matchMedia === 'function') {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    mq.addEventListener('change', applyMotion);
    scope.add(() => mq.removeEventListener('change', applyMotion));
  }

  const toast = (message: string, tone: 'info' | 'ok' | 'error' = 'info') => {
    const t = h('div', { class: 'ui-toast', 'data-tone': tone, testid: 'toast' }, message);
    toasts.append(t);
    while (toasts.children.length > 3) toasts.firstElementChild?.remove();
    try {
      if (toasts.matches(':popover-open')) toasts.hidePopover();
      toasts.showPopover();
    } catch {
      toasts.hidden = false;
    }
    setTimeout(() => {
      t.remove();
      if (!toasts.children.length) {
        try {
          toasts.hidePopover();
        } catch {
          return;
        }
      }
    }, 4000);
  };

  const getScreen = (id: ScreenId): Screen => {
    let s = screens.get(id);
    if (!s) {
      s = FACTORIES[id](ctx);
      s.el.dataset.screen = id;
      screens.set(id, s);
    }
    return s;
  };

  const show = (id: ScreenId, params: NavParams) => {
    const prev = current ? screens.get(current) : null;
    if (prev) {
      prev.leave?.();
      prev.el.remove();
    }
    current = id;
    const s = getScreen(id);
    root.dataset.layer = id === 'game' ? 'game' : 'menu';
    root.dataset.screen = id;
    if (menuScene) {
      if (id === 'game') menuScene.release();
      else menuScene.setActive(SCENE_SCREENS.has(id));
    }
    layer.append(s.el);
    s.enter?.(params);
    const focusTarget = s.el.querySelector<HTMLElement>('[data-autofocus]') ?? s.el.querySelector<HTMLElement>('h1');
    if (focusTarget) {
      if (!focusTarget.hasAttribute('tabindex') && focusTarget.tagName === 'H1') focusTarget.tabIndex = -1;
      focusTarget.focus({ preventScroll: true });
    }
  };

  let entering = false;
  const enter = async (opts: StartOptions) => {
    if (entering) return false;
    entering = true;
    loadingTitle.textContent = opts.kind === 'range' ? 'Test range' : mapInfo(opts.mapId).name;
    loadingSub.textContent = opts.kind === 'range' ? `${mapInfo(opts.mapId).name} · dummies and targets` : `${modeInfo(opts.mode).name} · finding a way in`;
    loadingFill.style.transform = 'scaleX(0)';
    loadingBar.removeAttribute('aria-valuenow');
    loading.dataset.indeterminate = '';
    loading.hidden = false;
    layer.inert = true;
    menuScene?.release();
    try {
      await o.game.start({
        ...opts,
        onProgress: f => {
          const v = Math.max(0, Math.min(1, f));
          delete loading.dataset.indeterminate;
          loadingFill.style.transform = `scaleX(${v.toFixed(3)})`;
          loadingBar.setAttribute('aria-valuenow', String(Math.round(v * 100)));
        },
      });
      return true;
    } catch (e) {
      toast(e instanceof Error && e.message ? `Could not enter the map: ${e.message}` : 'Could not enter the map.', 'error');
      if (menuScene && current && current !== 'game') menuScene.setActive(SCENE_SCREENS.has(current));
      return false;
    } finally {
      entering = false;
      loading.hidden = true;
      layer.inert = false;
    }
  };

  const ctx: UiContext = {
    bridge: o.bridge,
    game: o.game,
    settings,
    selection,
    root,
    layer,
    go(id, params = {}) {
      if (current && current !== id && current !== 'error' && id !== 'game' && !params.replace) history.push(current);
      if (id === 'landing') history.length = 0;
      show(id, params);
    },
    back() {
      const prev = history.pop() ?? 'landing';
      show(prev, {});
    },
    current: () => current ?? 'landing',
    toast,
    openSettings(origin) {
      if (!settingsDialog) settingsDialog = createSettingsDialog(ctx);
      settingsDialog.open(origin ?? null);
    },
    async playMatch(matchId) {
      const sel = selection.get();
      const room = o.bridge.room.get();
      const ok = await enter({ kind: 'match', matchId, mapId: room?.match.mapId ?? sel.mapId, mode: room?.match.mode ?? sel.mode });
      if (ok) ctx.go('game', { kind: 'match', ...(matchId ? { matchId } : {}) });
    },
    async enterRange() {
      const sel = selection.get();
      const ok = await enter({ kind: 'range', matchId: null, mapId: sel.mapId, mode: sel.mode });
      if (ok) ctx.go('game', { kind: 'range' });
    },
    reducedMotion: () => root.dataset.motion === 'reduce',
  };

  scope.add(
    o.bridge.connection.subscribe(c => {
      if (c.kind === 'offline' && current !== 'error') {
        banner.hidden = false;
        root.dataset.banner = '';
        banner.replaceChildren(
          alertBox(`Disconnected: ${c.reason}`, {
            label: 'Retry',
            testid: 'conn-retry',
            onClick: () => {
              o.bridge.connect().catch(() => toast('Still offline. Check the server and retry.', 'error'));
            },
          }),
        );
      } else {
        banner.hidden = true;
        delete root.dataset.banner;
        banner.replaceChildren();
      }
      if (c.kind === 'error' && current !== 'error') ctx.go('error');
    }),
  );

  scope.listen(window, 'keydown', e => {
    if (e.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;
    const s = current ? screens.get(current) : null;
    if (s?.onKey?.(e)) e.preventDefault();
  });

  installTestHook(ctx);
  show(o.initial ?? 'landing', {});
  o.bridge.connect().catch(() => undefined);

  return {
    ctx,
    destroy() {
      for (const s of screens.values()) s.leave?.();
      scope.dispose();
      bannerSize.disconnect();
      root.remove();
    },
  };
}
