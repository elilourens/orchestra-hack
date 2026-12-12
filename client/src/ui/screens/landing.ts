import { h } from '../core/h.ts';
import type { Screen, UiContext } from '../context.ts';
import { MAPS, MODES, mapInfo, modeInfo, type GameMode, type MapId } from '../bridge/types.ts';
import { promptInput } from '../components/kit.ts';
import { actAction, actGroup, ctaButton, faceCount, kicker, note, promptChips } from '../components/vault.ts';
import { FORGE_SUGGESTIONS } from './forgeStages.ts';
import { MAX_NAME_LENGTH } from '@oh/shared';

const MODE_SIDE: Record<GameMode, string> = { pvp: 'Free for all', zombies: 'Co-op waves', mixed: 'Both at once' };
const MAP_SIDE: Record<MapId, string> = { 'corgi-horror': 'Horror · after hours', 'corgi-cafe': 'Glossy · daylight' };

export function landingScreen(ctx: UiContext): Screen {
  const sel = ctx.selection;
  const nameInput = h('input', { class: 'ui-input ui-landing-name', id: 'callsign', testid: 'callsign', maxlength: String(MAX_NAME_LENGTH), autocomplete: 'nickname', spellcheck: 'false', value: ctx.bridge.myName.get() });
  const saveName = () => {
    const v = nameInput.value.trim();
    if (!v || v === ctx.bridge.myName.get()) return;
    ctx.bridge.setName(v).catch(e => ctx.toast((e as Error).message, 'error'));
  };
  nameInput.addEventListener('change', saveName);

  const playSub = h('span', { testid: 'play-summary' });
  const playBtn = ctaButton({
    label: h('span', { class: 'ui-landing-play-label' }, 'Play'),
    testid: 'play',
    size: 'hero',
    cls: 'ui-landing-play',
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

  const mapGroup = actGroup<MapId>({
    label: 'Map',
    testid: 'map-picker',
    value: sel.get().mapId,
    tone: 'var(--accent)',
    cls: 'ui-landing-maps',
    options: MAPS.map((m, i) => ({ value: m.id, label: `${m.name}. ${m.blurb}`, index: `0${i + 1}`, side: MAP_SIDE[m.id], figure: m.name, cap: m.blurb })),
    onChange: v => sel.update(s => ({ ...s, mapId: v })),
  });
  const modeGroup = actGroup<GameMode>({
    label: 'Mode',
    testid: 'mode-picker',
    value: sel.get().mode,
    tone: 'var(--violet-400)',
    cls: 'ui-landing-modes',
    options: MODES.map((m, i) => ({ value: m.id, label: `${m.name}. ${m.blurb}`, index: `0${i + 1}`, side: MODE_SIDE[m.id], figure: m.name, cap: m.blurb })),
    onChange: v => sel.update(s => ({ ...s, mode: v })),
  });
  sel.subscribe(s => {
    playSub.textContent = `${mapInfo(s.mapId).name} · ${modeInfo(s.mode).name}`;
    mapGroup.set(s.mapId);
    modeGroup.set(s.mode);
  });

  const online = h('span', { class: 'ui-num', testid: 'online-count' }, '0');
  const faces = faceCount({ testid: 'players-faces', label: n => `${n} ${n === 1 ? 'player' : 'players'} online`, me: () => ctx.bridge.myName.get() || 'You' });
  ctx.bridge.onlineCount.subscribe(n => {
    online.textContent = String(n);
    faces.set(n);
  });
  const conn = h('span', { testid: 'conn-state' });
  const connNote = note(conn, { tone: 'var(--success)' });
  connNote.classList.add('ui-landing-conn');
  ctx.bridge.connection.subscribe(c => {
    conn.textContent = c.kind === 'online' ? 'Connected' : c.kind === 'connecting' ? 'Connecting…' : 'Offline';
    connNote.dataset.tone = c.kind === 'online' ? 'ok' : c.kind === 'connecting' ? 'warn' : 'danger';
  });
  ctx.bridge.myName.subscribe(n => {
    if (document.activeElement !== nameInput) nameInput.value = n;
    faces.set(ctx.bridge.onlineCount.get());
  });

  const forgePrompt = promptInput({
    id: 'landing-forge-prompt',
    label: 'Describe a weapon to forge',
    placeholder: 'A shotgun carved from a church pew',
    testid: 'landing-forge-prompt',
    sendTestid: 'landing-forge-submit',
    sendLabel: 'Forge it',
    onSubmit: v => ctx.go('forge', { prompt: v, autostart: true }),
  });
  const chips = promptChips({
    items: FORGE_SUGGESTIONS.slice(0, 4),
    label: 'Prompt ideas',
    testid: 'landing-forge-idea',
    onPick: v => {
      forgePrompt.set(v);
      forgePrompt.field.focus();
    },
  });

  const menu = [
    { id: 'lobby', figure: 'Lobby', cap: 'Browse and create matches', run: () => ctx.go('lobby') },
    { id: 'forge', figure: 'Forge', cap: 'Describe a weapon, get a weapon', run: () => ctx.go('forge') },
    { id: 'character', figure: 'Corgi', cap: 'Forge a look for your corgi', run: () => ctx.go('character') },
    { id: 'loadout', figure: 'Loadout', cap: 'Equip weapons and characters', run: () => ctx.go('loadout') },
    { id: 'range', figure: 'Range', cap: 'Try weapons on dummies', run: () => void ctx.enterRange() },
    { id: 'settings', figure: 'Settings', cap: 'Controls, graphics, audio', run: (e: MouseEvent) => ctx.openSettings(e.currentTarget as Element) },
  ] as const;
  const menuLabels: Record<string, string> = { lobby: 'Lobby', forge: 'Weapon forge', character: 'Character', loadout: 'Loadout', range: 'Test range', settings: 'Settings' };
  const tiles = menu.map((m, i) =>
    actAction({ testid: `nav-${m.id}`, label: `${menuLabels[m.id]}. ${m.cap}`, index: `0${i + 1}`, side: '', figure: m.figure, cap: m.cap, tone: i % 2 ? 'var(--violet-400)' : 'var(--accent)', onClick: e => m.run(e) }),
  );

  const el = h(
    'div',
    { class: 'ui-screen ui-landing', testid: 'screen-landing' },
    h(
      'div',
      { class: 'ui-landing-grid' },
      h(
        'section',
        { class: 'ui-landing-hero', 'aria-labelledby': 'cw-title' },
        connNote,
        h('h1', { class: 'vx-title ui-landing-title', id: 'cw-title', tabindex: '-1' }, h('span', null, 'Corgi'), h('span', null, 'Wars')),
        h('p', { class: 'ui-landing-tag' }, 'A corgi cafe horror shooter. The cafe closed at midnight. Nobody went home.'),
        h(
          'div',
          { class: 'ui-landing-cta' },
          h('div', { class: 'ui-landing-namefield' }, h('label', { class: 'vx-kicker', for: 'callsign' }, 'Your name'), nameInput),
          playBtn,
          h('p', { class: 'ui-landing-play-sub' }, playSub),
        ),
        h(
          'section',
          { class: 'ui-landing-forge vx-plate', testid: 'landing-forge', 'aria-labelledby': 'landing-forge-title' },
          h('h2', { class: 'ui-landing-forge-title', id: 'landing-forge-title' }, 'Forge a weapon'),
          forgePrompt.el,
          chips,
        ),
        h('p', { class: 'ui-landing-status', testid: 'players-online' }, faces.el, h('span', null, online, ' online')),
      ),
      h(
        'div',
        { class: 'ui-landing-side' },
        h('section', { class: 'ui-landing-block', 'aria-labelledby': 'landing-map-k' }, kicker('01', 'Map', { id: 'landing-map-k' }), mapGroup.el),
        h('section', { class: 'ui-landing-block', 'aria-labelledby': 'landing-mode-k' }, kicker('02', 'Mode', { id: 'landing-mode-k' }), modeGroup.el),
        h('nav', { class: 'ui-landing-block', 'aria-labelledby': 'landing-menu-k' }, kicker('03', 'Menu', { id: 'landing-menu-k' }), h('div', { class: 'ui-landing-menu' }, ...tiles)),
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
