import { h } from '../core/h.ts';
import type { Screen, UiContext } from '../context.ts';
import { MAPS, MODES, mapInfo, modeInfo, type GameMode, type MapId } from '../bridge/types.ts';
import { button, choiceGroup, icon, region, segmented } from '../components/kit.ts';
import { MAX_NAME_LENGTH } from '@oh/shared';

export function landingScreen(ctx: UiContext): Screen {
  const sel = ctx.selection;
  const nameInput = h('input', { class: 'ui-input', id: 'callsign', testid: 'callsign', maxlength: String(MAX_NAME_LENGTH), autocomplete: 'nickname', spellcheck: 'false', value: ctx.bridge.myName.get() });
  const saveName = () => {
    const v = nameInput.value.trim();
    if (!v || v === ctx.bridge.myName.get()) return;
    ctx.bridge.setName(v).catch(e => ctx.toast((e as Error).message, 'error'));
  };
  nameInput.addEventListener('change', saveName);
  ctx.bridge.myName.subscribe(n => {
    if (document.activeElement !== nameInput) nameInput.value = n;
  });

  const playSub = h('span', { class: 'ui-play-sub', testid: 'play-summary' });
  const playBtn = button({
    label: h('span', { class: 'ui-play-label' }, h('span', null, 'Play'), playSub),
    icon: 'play',
    testid: 'play',
    variant: 'primary',
    size: 'lg',
    block: true,
    onClick: async () => {
      saveName();
      playBtn.disabled = true;
      playBtn.setAttribute('aria-busy', 'true');
      try {
        const s = sel.get();
        const m = await ctx.bridge.quickPlay(s.mapId, s.mode);
        await ctx.playMatch(m.id);
      } catch (e) {
        ctx.toast((e as Error).message || 'Could not start a match.', 'error');
      } finally {
        playBtn.disabled = false;
        playBtn.removeAttribute('aria-busy');
      }
    },
  });

  const mapGroup = choiceGroup<MapId>({
    label: 'Map',
    testid: 'map-picker',
    value: sel.get().mapId,
    options: MAPS.map(m => ({ value: m.id, title: m.name, body: m.blurb, extra: h('span', { class: 'ui-chip', 'data-tone': m.tone === 'horror' ? 'blood' : 'amber' }, m.tone === 'horror' ? 'Horror' : 'Glossy') })),
    onChange: v => sel.update(s => ({ ...s, mapId: v })),
  });
  const modeBlurb = h('p', { class: 'ui-hint', testid: 'mode-blurb' });
  const modeSeg = segmented<GameMode>({
    label: 'Mode',
    testid: 'mode-picker',
    value: sel.get().mode,
    options: MODES.map(m => ({ value: m.id, label: m.name })),
    onChange: v => sel.update(s => ({ ...s, mode: v })),
  });
  sel.subscribe(s => {
    playSub.textContent = `${mapInfo(s.mapId).name} · ${modeInfo(s.mode).name}`;
    modeBlurb.textContent = modeInfo(s.mode).blurb;
    mapGroup.set(s.mapId);
    modeSeg.set(s.mode);
  });

  const online = h('span', { class: 'ui-num', testid: 'online-count' }, '0');
  ctx.bridge.onlineCount.subscribe(n => {
    online.textContent = String(n);
  });
  const conn = h('span', { class: 'ui-chip', testid: 'conn-state' });
  ctx.bridge.connection.subscribe(c => {
    conn.textContent = c.kind === 'online' ? 'Connected' : c.kind === 'connecting' ? 'Connecting…' : 'Offline';
    conn.dataset.tone = c.kind === 'online' ? 'bile' : c.kind === 'connecting' ? 'amber' : 'blood';
  });

  const navItem = (label: string, hint: string, iconName: Parameters<typeof icon>[0], testid: string, onClick: (e: MouseEvent) => void) =>
    h('button', { type: 'button', class: 'ui-navitem', testid, onclick: onClick }, icon(iconName), h('span', { class: 'ui-navitem-text' }, h('span', { class: 'ui-navitem-label' }, label), h('span', { class: 'ui-navitem-hint' }, hint)));

  const el = h(
    'div',
    { class: 'ui-screen ui-landing', testid: 'screen-landing' },
    h(
      'div',
      { class: 'ui-landing-grid' },
      h(
        'section',
        { class: 'ui-landing-hero', 'aria-labelledby': 'cw-title' },
        h('p', { class: 'ui-smallcaps' }, 'A corgi cafe horror shooter'),
        h('h1', { class: 'ui-landing-title ui-display', id: 'cw-title', tabindex: '-1' }, h('span', null, 'Corgi'), h('span', { class: 'ui-landing-title-accent' }, 'Wars')),
        h('p', { class: 'ui-landing-tag ui-dim' }, 'The cafe closed at midnight. Nobody went home.'),
        h(
          'div',
          { class: 'ui-stack', 'data-gap': '3', style: 'max-width: 420px' },
          h('div', { class: 'ui-field' }, h('label', { class: 'ui-label', for: 'callsign' }, 'Your name'), nameInput),
          playBtn,
        ),
        h('p', { class: 'ui-row ui-landing-status', 'data-gap': '1' }, conn, h('span', { class: 'ui-chip', testid: 'players-online' }, h('span', { class: 'ui-dot', style: 'color: var(--bile)' }), online, ' players online')),
      ),
      h(
        'div',
        { class: 'ui-stack ui-landing-side', 'data-gap': '3' },
        region('Map', mapGroup.el),
        region('Mode', modeSeg.el, modeBlurb),
        h(
          'nav',
          { class: 'ui-navgrid', 'aria-label': 'More' },
          navItem('Lobby', 'Browse and create matches', 'users', 'nav-lobby', () => ctx.go('lobby')),
          navItem('Weapon forge', 'Describe a weapon, get a weapon', 'anvil', 'nav-forge', () => ctx.go('forge')),
          navItem('Character', 'Forge a look for your corgi', 'user', 'nav-character', () => ctx.go('character')),
          navItem('Loadout', 'Equip weapons and characters', 'grid', 'nav-loadout', () => ctx.go('loadout')),
          navItem('Test range', 'Try weapons on dummies', 'target', 'nav-range', async () => {
            const s = sel.get();
            await ctx.game.start({ kind: 'range', matchId: null, mapId: s.mapId, mode: s.mode });
            ctx.go('game', { kind: 'range' });
          }),
          navItem('Settings', 'Controls, graphics, audio', 'gear', 'nav-settings', e => ctx.openSettings(e.currentTarget as Element)),
        ),
      ),
    ),
  );

  return {
    el,
    enter() {
      nameInput.value = ctx.bridge.myName.get();
    },
  };
}
