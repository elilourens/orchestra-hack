import './../styles/lobby.css';
import { h } from '../core/h.ts';
import type { Screen, UiContext } from '../context.ts';
import { MAPS, MODES, mapInfo, modeInfo, type GameMode, type MapId, type MatchSummary, type RoomState } from '../bridge/types.ts';
import { alertBox, button, chip, choiceGroup, emptyState, faceStack, field, icon, region, segmented, slider } from '../components/kit.ts';
import { createDialog, type DialogHandle } from '../components/dialog.ts';
import { screenShell } from './shell.ts';
import { withBusy } from './busy.ts';

type ModeFilter = 'all' | GameMode;
type MapFilter = 'all' | MapId;

function stateChip(m: MatchSummary): HTMLElement {
  if (m.state === 'open' && m.players >= m.maxPlayers) return chip('Full', 'warn');
  if (m.state === 'open') return chip([h('span', { class: 'ui-dot' }), 'Open'], 'ok');
  if (m.state === 'running') return chip([h('span', { class: 'ui-dot' }), 'In progress'], 'accent');
  return chip('Ending');
}

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export function lobbyScreen(ctx: UiContext): Screen {
  let modeFilter: ModeFilter = 'all';
  let mapFilter: MapFilter = 'all';
  const list = h('ul', { class: 'ui-matchlist', testid: 'lobby-list', 'aria-label': 'Open matches' });
  const count = h('span', { class: 'ui-chip ui-num', testid: 'lobby-count' }, '0');
  const alertSlot = h('div', { class: 'ui-lobby-alert' });
  let createDialogHandle: DialogHandle | null = null;

  const showError = (message: string, retry: () => void) => {
    alertSlot.replaceChildren(
      alertBox(message, {
        label: 'Retry',
        testid: 'lobby-retry',
        onClick: () => {
          alertSlot.replaceChildren();
          retry();
        },
      }, 'lobby-error'),
    );
  };

  const join = async (m: MatchSummary, btn: HTMLButtonElement) => {
    alertSlot.replaceChildren();
    try {
      await withBusy(btn, () => ctx.bridge.joinMatch(m.id));
      ctx.go('room');
    } catch (e) {
      showError(errMsg(e, 'Could not join that match.'), () => {
        const again = list.querySelector<HTMLButtonElement>(`[data-testid="lobby-join-${m.id}"]`);
        if (again) void join(m, again);
      });
    }
  };

  const quickBtn = button({
    label: 'Quick play',
    icon: 'play',
    variant: 'primary',
    testid: 'lobby-quickplay',
    onClick: () => void quickPlay(quickBtn),
  });
  const quickPlay = async (btn: HTMLButtonElement) => {
    alertSlot.replaceChildren();
    try {
      const s = ctx.selection.get();
      await withBusy(btn, () => ctx.bridge.quickPlay(s.mapId, s.mode));
      ctx.go('room');
    } catch (e) {
      showError(errMsg(e, 'Quick play failed.'), () => void quickPlay(btn));
    }
  };
  const openCreate = (origin: Element | null) => {
    if (!createDialogHandle) createDialogHandle = buildCreateDialog(ctx, showError);
    createDialogHandle.open(origin);
  };
  const createBtn = button({ label: 'Create match', icon: 'plus', testid: 'lobby-create', onClick: e => openCreate(e.currentTarget as Element) });

  const render = () => {
    const all = ctx.bridge.matches.get();
    const shown = all.filter(m => (modeFilter === 'all' || m.mode === modeFilter) && (mapFilter === 'all' || m.mapId === mapFilter));
    count.textContent = `${shown.length} of ${all.length}`;
    if (!shown.length) {
      const actions = h(
        'div',
        { class: 'ui-row', style: 'justify-content: center' },
        button({ label: 'Create match', icon: 'plus', variant: 'primary', testid: 'lobby-empty-create', onClick: e => openCreate(e.currentTarget as Element) }),
        button({ label: 'Quick play', icon: 'play', testid: 'lobby-empty-quickplay', onClick: e => void quickPlay(e.currentTarget as HTMLButtonElement) }),
      );
      const filtered = all.length > 0;
      list.replaceChildren(
        h(
          'li',
          { class: 'ui-matchlist-empty' },
          emptyState(filtered ? 'No matches fit' : 'The cafe is empty', filtered ? 'Nothing matches these filters. Start one yourself, or let quick play find a seat.' : 'Nobody is playing right now. Open the doors yourself.', actions, 'lobby-empty'),
        ),
      );
      return;
    }
    list.replaceChildren(
      ...shown.map(m => {
        const full = m.players >= m.maxPlayers;
        const joinable = m.state === 'open' && !full;
        const joinBtn = button({
          label: 'Join',
          testid: `lobby-join-${m.id}`,
          variant: joinable ? 'primary' : 'secondary',
          disabled: !joinable,
          ariaLabel: `Join ${m.name}`,
          onClick: e => void join(m, e.currentTarget as HTMLButtonElement),
        });
        return h(
          'li',
          { class: 'ui-match', testid: `lobby-match-${m.id}` },
          h(
            'div',
            { class: 'ui-match-main' },
            h('span', { class: 'ui-match-name ui-truncate' }, m.name),
            h('span', { class: 'ui-match-meta ui-truncate' }, `${mapInfo(m.mapId).name} · ${modeInfo(m.mode).name}`),
          ),
          h('div', { class: 'ui-match-side' }, h('span', { class: 'ui-match-players ui-num', 'aria-label': `${m.players} of ${m.maxPlayers} players` }, icon('users'), `${m.players}/${m.maxPlayers}`), stateChip(m), joinBtn),
        );
      }),
    );
  };

  const modeSeg = segmented<ModeFilter>({
    label: 'Filter by mode',
    testid: 'lobby-filter-mode',
    value: 'all',
    options: [{ value: 'all', label: 'All' }, ...MODES.map(m => ({ value: m.id, label: m.name }))],
    onChange: v => {
      modeFilter = v;
      render();
    },
  });
  const mapSeg = segmented<MapFilter>({
    label: 'Filter by map',
    testid: 'lobby-filter-map',
    value: 'all',
    options: [{ value: 'all', label: 'All maps' }, ...MAPS.map(m => ({ value: m.id, label: m.name }))],
    onChange: v => {
      mapFilter = v;
      render();
    },
  });

  const connAlert = h('div', { class: 'ui-lobby-alert' });
  ctx.bridge.connection.subscribe(c => {
    if (c.kind === 'offline' || c.kind === 'error') {
      connAlert.replaceChildren(
        alertBox(`Match list unavailable: ${c.reason}`, {
          label: 'Retry',
          testid: 'lobby-conn-retry',
          onClick: () => {
            ctx.bridge.connect().catch(() => ctx.toast('Still offline. Retry in a moment.', 'error'));
          },
        }, 'lobby-conn-error'),
      );
    } else connAlert.replaceChildren();
  });

  ctx.bridge.matches.subscribe(() => render());

  const el = screenShell(ctx, {
    title: 'Lobby',
    testid: 'lobby',
    body: [
      h('div', { class: 'ui-lobby-actions' }, quickBtn, createBtn, h('p', { class: 'ui-hint ui-lobby-qp-hint', testid: 'lobby-qp-summary' })),
      connAlert,
      region('Filter', h('div', { class: 'ui-lobby-filters' }, modeSeg.el, mapSeg.el)),
      h(
        'section',
        { class: 'ui-stack', 'aria-labelledby': 'lobby-list-title' },
        h('div', { class: 'ui-row' }, h('h2', { class: 'ui-region-title', id: 'lobby-list-title' }, 'Matches'), count),
        alertSlot,
        list,
      ),
    ],
  });
  const qpHint = el.querySelector<HTMLElement>('.ui-lobby-qp-hint')!;
  ctx.selection.subscribe(s => {
    qpHint.textContent = `Quick play joins or opens ${mapInfo(s.mapId).name} · ${modeInfo(s.mode).name}`;
  });

  return {
    el,
    enter() {
      alertSlot.replaceChildren();
      render();
    },
  };
}

function buildCreateDialog(ctx: UiContext, showError: (msg: string, retry: () => void) => void): DialogHandle {
  const sel = ctx.selection.get();
  let mapId: MapId = sel.mapId;
  let mode: GameMode = sel.mode;
  let maxPlayers = 8;
  const nameInput = h('input', { class: 'ui-input', testid: 'create-name', maxlength: '32', autocomplete: 'off', placeholder: `${ctx.bridge.myName.get()}'s match` });
  const mapGroup = choiceGroup<MapId>({
    label: 'Map',
    testid: 'create-map',
    value: mapId,
    options: MAPS.map(m => ({ value: m.id, title: m.name, body: m.tone === 'horror' ? 'Horror' : 'Glossy' })),
    onChange: v => {
      mapId = v;
    },
  });
  const modeSeg = segmented<GameMode>({
    label: 'Mode',
    testid: 'create-mode',
    value: mode,
    options: MODES.map(m => ({ value: m.id, label: m.name })),
    onChange: v => {
      mode = v;
    },
  });
  const submit = button({ label: 'Create match', icon: 'plus', variant: 'primary', testid: 'create-submit', type: 'submit' });
  const cancel = button({ label: 'Cancel', testid: 'create-cancel', onClick: () => d.close() });
  const form = h(
    'form',
    { class: 'ui-stack', 'data-gap': '3', testid: 'create-form' },
    field('Match name', nameInput, 'Leave empty to use the suggestion.'),
    region('Map', mapGroup.el),
    region('Mode', modeSeg.el),
    slider({ label: 'Max players', min: 2, max: 16, step: 1, value: maxPlayers, testid: 'create-max', onChange: v => (maxPlayers = v) }),
    h('div', { class: 'ui-dialog-foot' }, cancel, submit),
  );
  form.addEventListener('submit', e => {
    e.preventDefault();
    const name = nameInput.value.trim() || `${ctx.bridge.myName.get()}'s match`;
    const run = async () => {
      try {
        await withBusy(submit, () => ctx.bridge.createMatch({ mapId, mode, name, maxPlayers }));
        d.close();
        ctx.go('room');
      } catch (err) {
        d.close();
        showError(errMsg(err, 'Could not create the match.'), () => form.requestSubmit());
      }
    };
    void run();
  });
  const d = createDialog({
    title: 'Create match',
    testid: 'create-dialog',
    host: ctx.root,
    body: form,
    onClose: () => {
      nameInput.value = '';
    },
  });
  const origOpen = d.open.bind(d);
  d.open = origin => {
    const s = ctx.selection.get();
    mapId = s.mapId;
    mode = s.mode;
    mapGroup.set(mapId);
    modeSeg.set(mode);
    nameInput.placeholder = `${ctx.bridge.myName.get()}'s match`;
    origOpen(origin);
    nameInput.focus();
  };
  return d;
}

export function roomScreen(ctx: UiContext): Screen {
  const info = h('div', { class: 'ui-room-info', testid: 'room-info' });
  const members = h('ul', { class: 'ui-members', testid: 'room-members', 'aria-label': 'Players' });
  const status = h('p', { class: 'ui-hint', testid: 'room-status', 'aria-live': 'polite' });
  const content = h('div', { class: 'ui-stack', 'data-gap': '4' });
  let unsub: (() => void) | null = null;

  const readyBtn = button({ label: 'Ready up', icon: 'check', testid: 'room-ready', variant: 'secondary', onClick: () => void toggleReady() });
  readyBtn.setAttribute('aria-pressed', 'false');
  const startBtn = button({ label: 'Start match', icon: 'play', testid: 'room-start', variant: 'primary', size: 'lg', onClick: () => void start() });
  const loadoutBtn = button({ label: 'Change loadout', icon: 'grid', testid: 'room-loadout', onClick: () => ctx.go('loadout') });
  const leaveBtn = button({ label: 'Leave', icon: 'door', testid: 'room-leave', variant: 'danger', onClick: () => void leave() });

  const toggleReady = async () => {
    const r = ctx.bridge.room.get();
    const me = r?.members.find(m => m.isYou);
    if (!r || !me) return;
    const next = !me.ready;
    setReadyLook(next);
    try {
      await ctx.bridge.setReady(next);
    } catch (e) {
      setReadyLook(!next);
      ctx.toast(errMsg(e, 'Could not change ready state.'), 'error');
    }
  };

  const setReadyLook = (ready: boolean) => {
    readyBtn.setAttribute('aria-pressed', String(ready));
    readyBtn.dataset.variant = ready ? 'primary' : 'secondary';
    const label = readyBtn.lastChild;
    if (label && label.nodeType === 3) label.textContent = ready ? 'Ready' : 'Ready up';
  };

  const start = async () => {
    const r = ctx.bridge.room.get();
    if (!r) return;
    try {
      await withBusy(startBtn, async () => {
        await ctx.bridge.startMatch();
        await ctx.playMatch(r.match.id);
      });
    } catch (e) {
      ctx.toast(errMsg(e, 'Could not start the match.'), 'error');
    }
  };

  const leave = async () => {
    try {
      await withBusy(leaveBtn, () => ctx.bridge.leaveMatch());
    } catch (e) {
      ctx.toast(errMsg(e, 'Could not leave cleanly.'), 'error');
    }
    ctx.go('lobby');
  };

  const el = screenShell(ctx, { title: 'Match', testid: 'room', body: content });
  const title = el.querySelector<HTMLElement>('.ui-topbar-title')!;

  const render = (r: RoomState | null) => {
    if (!r) {
      title.textContent = 'Match';
      content.replaceChildren(
        emptyState('Not in a match', 'You left this match or it ended. Pick another one in the lobby.', button({ label: 'Back to lobby', icon: 'users', variant: 'primary', testid: 'room-empty-lobby', onClick: () => ctx.go('lobby') }), 'room-empty'),
      );
      return;
    }
    title.textContent = r.match.name;
    const map = mapInfo(r.match.mapId);
    info.replaceChildren(
      h('div', { class: 'ui-room-fact' }, h('span', { class: 'ui-label' }, 'Map'), h('span', { class: 'ui-room-fact-value' }, map.name)),
      h('div', { class: 'ui-room-fact' }, h('span', { class: 'ui-label' }, 'Mode'), h('span', { class: 'ui-room-fact-value' }, modeInfo(r.match.mode).name)),
      h('div', { class: 'ui-room-fact' }, h('span', { class: 'ui-label' }, 'Players'), h('span', { class: 'ui-row ui-room-players', 'data-gap': '2' }, h('span', { class: 'ui-room-fact-value ui-num' }, `${r.members.length}/${r.match.maxPlayers}`), faceStack(r.members.map(m => m.name), { label: r.members.map(m => m.name).join(', '), testid: 'room-faces', me: r.members.find(m => m.isYou)?.name }))),
    );
    members.replaceChildren(
      ...r.members.map(m =>
        h(
          'li',
          { class: 'ui-member', 'data-you': m.isYou ? '' : undefined, 'data-ready': m.ready ? '' : undefined, testid: `room-member-${m.id}` },
          h('span', { class: 'ui-member-name ui-truncate' }, m.name),
          m.isYou ? chip('You') : null,
          m.isHost ? chip('Host', 'warn') : null,
          h('span', { class: 'ui-member-ready' }, m.ready ? icon('check') : h('span', { class: 'ui-member-wait', 'aria-hidden': 'true' }), m.ready ? 'Ready' : 'Not ready'),
        ),
      ),
    );
    const me = r.members.find(m => m.isYou);
    setReadyLook(me?.ready ?? false);
    startBtn.disabled = !r.canStart;
    startBtn.hidden = !r.canStart;
    const readyCount = r.members.filter(m => m.ready).length;
    status.textContent = r.canStart ? `${readyCount} of ${r.members.length} ready. Start when you like; latecomers can still join.` : 'Waiting for the host to start the match.';
    if (!content.contains(info)) {
      content.replaceChildren(
        region('Match', info),
        region('Players', members),
        h('div', { class: 'ui-room-actions' }, h('div', { class: 'ui-row' }, startBtn, readyBtn), status, h('div', { class: 'ui-row' }, loadoutBtn, leaveBtn)),
      );
    }
  };

  return {
    el,
    enter() {
      unsub?.();
      content.replaceChildren();
      unsub = ctx.bridge.room.subscribe(r => render(r));
    },
    leave() {
      unsub?.();
      unsub = null;
    },
  };
}
