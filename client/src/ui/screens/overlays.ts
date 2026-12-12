import { h, uid } from '../core/h.ts';
import type { UiContext } from '../context.ts';
import { button, icon } from '../components/kit.ts';
import { confirmDialog, createDialog, type DialogHandle } from '../components/dialog.ts';
import { mapInfo, modeInfo, type EndOfMatch, type GameMode, type MapId } from '../bridge/types.ts';
import type { DeathInfo, ScoreRow } from '../game/types.ts';
import type { PauseForge } from './pauseForge.ts';
import { actAction, ctaButton, fitFigure, note } from '../components/vault.ts';
import { keyLabel } from '../core/settings.ts';

export function sortScores(rows: readonly ScoreRow[]): ScoreRow[] {
  return [...rows].sort((a, b) => b.kills + b.zombieKills - (a.kills + a.zombieKills) || a.deaths - b.deaths || a.name.localeCompare(b.name));
}

export function outcomeHeadline(end: Pick<EndOfMatch, 'outcome' | 'wavesSurvived'>): string {
  if (end.outcome === 'win') return 'Victory';
  if (end.outcome === 'loss') return 'Defeat';
  if (end.outcome === 'overrun') return 'Overrun';
  const n = end.wavesSurvived ?? 0;
  return `Survived ${n} ${n === 1 ? 'wave' : 'waves'}`;
}

export function scoreTable(rows: readonly ScoreRow[], testid: string): HTMLElement {
  const body = h('tbody');
  for (const r of sortScores(rows)) {
    body.append(
      h(
        'tr',
        { 'data-you': r.isYou ? '' : undefined, 'data-dead': r.alive ? undefined : '', testid: `${testid}-row` },
        h('th', { scope: 'row', class: 'ov-name' }, h('span', { class: 'ui-truncate ov-name-text' }, r.name), r.isYou ? h('span', { class: 'ui-chip ov-you' }, 'You') : null),
        h('td', { class: 'ui-num' }, String(r.kills)),
        h('td', { class: 'ui-num' }, String(r.deaths)),
        h('td', { class: 'ui-num' }, String(r.zombieKills)),
        h('td', { class: 'ui-num', 'data-ping': r.ping > 150 ? 'bad' : r.ping > 80 ? 'warn' : 'ok' }, String(Math.round(r.ping))),
      ),
    );
  }
  return h(
    'div',
    { class: 'ov-table-wrap' },
    h(
      'table',
      { class: 'ov-table', testid },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Player'), h('th', { scope: 'col', title: 'Kills' }, 'K'), h('th', { scope: 'col', title: 'Deaths' }, 'D'), h('th', { scope: 'col', title: 'Zombie kills' }, 'ZK'), h('th', { scope: 'col' }, 'Ping'))),
      body,
    ),
  );
}

function matchLabel(ctx: UiContext): { mapId: MapId; mode: GameMode } {
  const room = ctx.bridge.room.get();
  if (room) return { mapId: room.match.mapId, mode: room.match.mode };
  return ctx.selection.get();
}

export class Scoreboard {
  readonly el: HTMLElement;
  private readonly ctx: UiContext;
  private readonly head: HTMLElement;
  private readonly slot: HTMLElement;
  private unsub: (() => void) | null = null;
  private range = false;

  constructor(ctx: UiContext) {
    this.ctx = ctx;
    const titleId = uid('sb');
    this.head = h('p', { class: 'ui-dim' });
    this.slot = h('div');
    this.el = h(
      'section',
      { class: 'ov-scoreboard', testid: 'scoreboard', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': titleId, hidden: true },
      h('header', { class: 'ov-sb-head' }, h('h2', { class: 'ui-display ov-sb-title', id: titleId }, 'Scoreboard'), this.head),
      this.slot,
    );
  }

  setRange(v: boolean): void {
    this.range = v;
  }

  isOpen(): boolean {
    return !this.el.hidden;
  }

  show(): void {
    if (!this.el.hidden) return;
    const m = matchLabel(this.ctx);
    this.head.textContent = this.range ? `${mapInfo(m.mapId).name} · Test range` : `${mapInfo(m.mapId).name} · ${modeInfo(m.mode).name}`;
    this.el.hidden = false;
    this.unsub = this.ctx.game.scoreboard.subscribe(rows => this.slot.replaceChildren(scoreTable(rows, 'scoreboard-table')));
  }

  hide(): void {
    this.el.hidden = true;
    this.unsub?.();
    this.unsub = null;
  }
}

export interface PauseHandlers {
  onLoadout: () => void;
  onLeave: () => void;
  onClosed: () => void;
}

export class PauseMenu {
  readonly dialog: DialogHandle;
  private readonly ctx: UiContext;
  private readonly sbSlot: HTMLElement;
  private readonly sbBtn: HTMLButtonElement;
  private readonly leaveBtn: HTMLButtonElement;
  private readonly resumeBtn: HTMLButtonElement;
  private readonly liveNote: HTMLElement;
  private readonly forge: PauseForge;
  private range = false;
  private sbUnsub: (() => void) | null = null;

  constructor(ctx: UiContext, hd: PauseHandlers, forge: PauseForge) {
    this.ctx = ctx;
    this.forge = forge;
    this.sbSlot = h('div', { class: 'ov-pause-sb', hidden: true });
    this.liveNote = note('Match still running', { testid: 'pause-live', tone: 'var(--success)' });
    this.resumeBtn = ctaButton({ label: [h('span', null, 'Resume'), h('kbd', { class: 'vx-key ov-pause-esc' }, 'Esc')], testid: 'pause-resume', size: 'hero', cls: 'ov-pause-resume', onClick: () => this.dialog.close() });
    this.resumeBtn.setAttribute('aria-keyshortcuts', 'Escape');
    const tone = (i: number) => (i % 2 ? 'var(--violet-400)' : 'var(--accent)');
    const settingsBtn = actAction({ testid: 'pause-settings', label: 'Settings', index: '01', side: '', figure: 'Settings', cap: 'Controls, sound and picture.', tone: tone(0), onClick: e => ctx.openSettings(e.currentTarget as Element) });
    const loadoutBtn = actAction({ testid: 'pause-loadout', label: 'Loadout', index: '02', side: '', figure: 'Loadout', cap: 'Swap weapons and your corgi.', tone: tone(1), onClick: () => hd.onLoadout() });
    this.sbBtn = actAction({ testid: 'pause-scoreboard', label: 'Scoreboard', index: '03', side: keyLabel(ctx.settings.get().keys.scoreboard), figure: 'Scores', cap: 'Who is ahead right now.', tone: tone(0), onClick: () => this.toggleScores() });
    this.sbBtn.setAttribute('aria-expanded', 'false');
    const sbKey = this.sbBtn.querySelector('.vx-act-top > span');
    ctx.settings.value.subscribe(s => {
      if (sbKey) sbKey.textContent = keyLabel(s.keys.scoreboard);
    });
    this.leaveBtn = actAction({
      testid: 'pause-leave',
      label: 'Leave match',
      index: '04',
      side: '',
      figure: 'Leave',
      cap: 'Back to the main menu.',
      tone: 'var(--danger-fill)',
      onClick: async e => {
        const ok = await confirmDialog(
          ctx.root,
          this.range
            ? { title: 'Exit the range?', body: 'You will go back to the main menu.', confirm: 'Exit range', testid: 'confirm-leave', danger: true }
            : { title: 'Leave this match?', body: 'Your score in this match will be lost and you will go back to the main menu.', confirm: 'Leave match', testid: 'confirm-leave', danger: true },
          e.currentTarget as Element,
        );
        if (ok) hd.onLeave();
      },
    });
    this.leaveBtn.dataset.tone = 'danger';
    this.dialog = createDialog({
      title: 'Paused',
      testid: 'pause',
      host: ctx.root,
      kind: 'wide',
      closeLabel: 'Resume',
      onClose: () => {
        this.hideScores();
        this.forge.setVisible(false);
        hd.onClosed();
      },
      body: h(
        'div',
        { class: 'ov-pause' },
        h(
          'nav',
          { class: 'ov-pause-menu', 'aria-label': 'Pause menu' },
          this.liveNote,
          this.resumeBtn,
          h('div', { class: 'ov-pause-tiles' }, settingsBtn, loadoutBtn, this.sbBtn, this.leaveBtn),
        ),
        forge.el,
        this.sbSlot,
      ),
    });
    this.dialog.el.classList.add('ov-pause-dlg');
  }

  setRange(v: boolean): void {
    this.range = v;
    const label = v ? 'Exit range' : 'Leave match';
    this.leaveBtn.setAttribute('aria-label', label);
    const fig = this.leaveBtn.querySelector<HTMLElement>('.vx-act-num');
    if (fig) {
      fig.textContent = v ? 'Exit' : 'Leave';
      fitFigure(fig);
    }
    this.liveNote.lastChild!.textContent = v ? 'Practice range' : 'Match still running';
  }

  open(origin?: Element | null, focusForge = false): void {
    this.dialog.open(origin ?? null);
    this.forge.setVisible(true);
    if (focusForge) this.forge.focusPrompt();
    else this.resumeBtn.focus();
  }

  isOpen(): boolean {
    return this.dialog.isOpen();
  }

  close(): void {
    this.dialog.close();
  }

  private toggleScores(): void {
    if (this.sbSlot.hidden) {
      this.sbSlot.hidden = false;
      this.sbBtn.setAttribute('aria-expanded', 'true');
      this.sbUnsub = this.ctx.game.scoreboard.subscribe(rows => this.sbSlot.replaceChildren(scoreTable(rows, 'pause-scoreboard-table')));
    } else this.hideScores();
  }

  private hideScores(): void {
    this.sbSlot.hidden = true;
    this.sbBtn.setAttribute('aria-expanded', 'false');
    this.sbUnsub?.();
    this.sbUnsub = null;
  }
}

export interface DeathHandlers {
  onRespawn: () => void;
  onLoadout: () => void;
  onForge: () => void;
  onLeave: () => void;
}

const RING_R = 28;
const RING_C = 2 * Math.PI * RING_R;

export class DeathScreen {
  readonly el: HTMLElement;
  private readonly ctx: UiContext;
  private readonly title: HTMLElement;
  private readonly by: HTMLElement;
  private readonly num: HTMLElement;
  private readonly ring: SVGCircleElement;
  private readonly respawnBtn: HTMLButtonElement;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ringAnim: Animation | null = null;

  constructor(ctx: UiContext, hd: DeathHandlers) {
    this.ctx = ctx;
    const titleId = uid('death');
    this.title = h('h2', { class: 'ui-display ov-death-title', id: titleId, tabindex: '-1' }, 'You died');
    this.by = h('p', { class: 'ov-death-by' });
    this.num = h('span', { class: 'ov-ring-num ui-num' }, '0');
    const svgNs = 'http://www.w3.org/2000/svg';
    const svgEl = document.createElementNS(svgNs, 'svg');
    svgEl.setAttribute('viewBox', '0 0 64 64');
    svgEl.setAttribute('class', 'ov-ring-svg');
    svgEl.setAttribute('aria-hidden', 'true');
    const track = document.createElementNS(svgNs, 'circle');
    track.setAttribute('cx', '32');
    track.setAttribute('cy', '32');
    track.setAttribute('r', String(RING_R));
    track.setAttribute('class', 'ov-ring-track');
    this.ring = document.createElementNS(svgNs, 'circle');
    this.ring.setAttribute('cx', '32');
    this.ring.setAttribute('cy', '32');
    this.ring.setAttribute('r', String(RING_R));
    this.ring.setAttribute('class', 'ov-ring-fill');
    this.ring.setAttribute('stroke-dasharray', RING_C.toFixed(2));
    svgEl.append(track, this.ring);
    this.respawnBtn = ctaButton({ label: 'Respawn', testid: 'death-respawn', size: 'hero', cls: 'ov-death-respawn', onClick: () => hd.onRespawn() });
    this.respawnBtn.disabled = true;
    this.el = h(
      'section',
      { class: 'ov-death ui-interactive', testid: 'death', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': titleId, hidden: true },
      h(
        'div',
        { class: 'ov-death-box' },
        h('div', { class: 'ov-death-head' }, this.title, this.by),
        h('div', { class: 'ov-ring', testid: 'death-countdown', role: 'timer', 'aria-live': 'off' }, svgEl, this.num),
        h(
          'div',
          { class: 'ov-death-actions' },
          this.respawnBtn,
          h(
            'div',
            { class: 'ov-death-secondary' },
            button({ label: 'Change loadout', icon: 'grid', testid: 'death-loadout', onClick: () => hd.onLoadout() }),
            button({ label: 'Forge a weapon', icon: 'anvil', testid: 'death-forge', onClick: () => hd.onForge() }),
            button({ label: 'Leave match', icon: 'door', variant: 'danger', testid: 'death-leave', onClick: () => hd.onLeave() }),
          ),
        ),
      ),
    );
  }

  isOpen(): boolean {
    return !this.el.hidden;
  }

  show(d: DeathInfo): void {
    this.stopTimer();
    this.by.replaceChildren(
      ...(d.killerIsZombie ? [icon('skull', 'ov-death-skull')] : []),
      h('span', null, 'Killed by '),
      h('strong', { class: 'ov-death-killer', 'data-zombie': d.killerIsZombie ? '' : undefined }, d.killer),
      h('span', null, ` with ${d.weapon}${d.headshot ? ' (headshot)' : ''}`),
    );
    this.el.hidden = false;
    this.respawnBtn.disabled = true;
    const end = Date.now() + Math.max(0, d.respawnMs);
    this.ringAnim?.cancel();
    if (!this.ctx.reducedMotion() && d.respawnMs > 0) {
      this.ringAnim = this.ring.animate([{ strokeDashoffset: '0' }, { strokeDashoffset: RING_C.toFixed(2) }], { duration: d.respawnMs, easing: 'linear', fill: 'forwards' });
    } else this.ring.style.strokeDashoffset = '0';
    const tick = () => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      if (this.num.textContent !== String(left)) this.num.textContent = String(left);
      if (left <= 0) {
        this.stopTimer();
        this.respawnBtn.disabled = false;
        const active = document.activeElement;
        if (!document.querySelector('dialog[open]') && (!active || active === document.body || this.el.contains(active))) this.respawnBtn.focus();
      }
    };
    tick();
    if (this.respawnBtn.disabled) this.timer = setInterval(tick, 200);
    this.title.focus({ preventScroll: true });
  }

  hide(): void {
    this.stopTimer();
    this.ringAnim?.cancel();
    this.ringAnim = null;
    this.el.hidden = true;
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

export interface EndHandlers {
  onAgain: (end: EndOfMatch) => Promise<void>;
  onLoadout: () => void;
  onForge: () => void;
  onMenu: () => void;
}

function fmtDuration(s: number): string {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

export class EndScreen {
  readonly el: HTMLElement;
  private readonly ctx: UiContext;
  private readonly hd: EndHandlers;
  private readonly content: HTMLElement;
  private shownOnce = false;
  private current: EndOfMatch | null = null;

  constructor(ctx: UiContext, hd: EndHandlers) {
    this.ctx = ctx;
    this.hd = hd;
    this.content = h('div', { class: 'ov-end-box' });
    this.el = h('section', { class: 'ov-end ui-interactive', testid: 'end', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Match over', hidden: true }, this.content);
  }

  isOpen(): boolean {
    return !this.el.hidden;
  }

  showing(): EndOfMatch | null {
    return this.el.hidden ? null : this.current;
  }

  show(end: EndOfMatch): void {
    if (this.current === end && !this.el.hidden) return;
    this.current = end;
    const me = end.players.find(p => p.isYou) ?? null;
    const titleId = uid('end');
    const headline = outcomeHeadline(end);
    const winnerText = end.winner ? (end.winner.isYou ? 'You came out on top' : `Winner: ${end.winner.name}`) : end.outcome === 'overrun' ? 'No one made it out' : 'No winner';
    const tone = end.outcome === 'loss' || end.outcome === 'overrun' ? 'bad' : 'good';
    const tile = (label: string, value: string, cap: string, testid: string, i: number, o: { text?: boolean; tone?: 'accent' } = {}) =>
      h(
        'div',
        { class: 'ov-tile', testid, 'data-tone': o.tone, style: `--i: ${i}` },
        h('i', { class: 'ov-tile-bar', 'aria-hidden': 'true' }),
        h('span', { class: 'ov-tile-label' }, label),
        h('span', { class: `ov-tile-num ui-truncate${o.text ? '' : ' ui-num'}`, 'data-text': o.text ? '' : undefined, title: value }, value),
        h('span', { class: 'ov-tile-cap ui-truncate' }, cap),
      );
    const kills = me ? me.kills + me.zombieKills : 0;
    const tiles: HTMLElement[] = [];
    if (end.wavesSurvived !== null) tiles.push(tile('Waves survived', String(end.wavesSurvived), end.wavesSurvived === 1 ? 'wave held' : 'waves held', 'end-waves', tiles.length));
    tiles.push(tile('Your kills', String(kills), me ? `${me.kills} players · ${me.zombieKills} zombies` : 'players and zombies', 'end-kills', tiles.length, { tone: 'accent' }));
    tiles.push(tile('Best weapon', me?.bestWeapon || '—', 'your top damage dealer', 'end-best-weapon', tiles.length, { text: true }));
    tiles.push(tile('Duration', fmtDuration(end.durationS), 'minutes in the cafe', 'end-duration', tiles.length));
    const callouts = h('div', { class: 'ov-callouts' }, ...tiles);
    const sorted = [...end.players].sort((a, b) => b.kills + b.zombieKills - (a.kills + a.zombieKills) || b.damage - a.damage);
    const body = h('tbody');
    sorted.forEach((p, i) => {
      body.append(
        h(
          'tr',
          { 'data-you': p.isYou ? '' : undefined, style: `--i: ${Math.min(i, 6)}`, testid: 'end-row' },
          h('th', { scope: 'row', class: 'ov-name' }, h('span', { class: 'ui-truncate ov-name-text' }, p.name), p.isYou ? h('span', { class: 'ui-chip ov-you' }, 'You') : null),
          h('td', { class: 'ui-num' }, String(p.kills)),
          h('td', { class: 'ui-num' }, String(p.deaths)),
          h('td', { class: 'ui-num' }, String(p.zombieKills)),
          h('td', { class: 'ui-num' }, String(Math.round(p.damage))),
          h('td', { class: 'ov-weapon' }, h('span', { class: 'ui-truncate ov-weapon-text' }, p.bestWeapon)),
        ),
      );
    });
    const table = h(
      'div',
      { class: 'ov-table-wrap' },
      h(
        'table',
        { class: 'ov-table ov-end-table', testid: 'end-table', 'aria-label': 'Player stats' },
        h(
          'thead',
          null,
          h('tr', null, h('th', { scope: 'col' }, 'Player'), h('th', { scope: 'col', title: 'Kills' }, 'K'), h('th', { scope: 'col', title: 'Deaths' }, 'D'), h('th', { scope: 'col', title: 'Zombie kills' }, 'ZK'), h('th', { scope: 'col' }, 'Damage'), h('th', { scope: 'col' }, 'Best weapon')),
        ),
        body,
      ),
    );
    const again = ctaButton({
      label: 'Play again',
      testid: 'end-again',
      size: 'hero',
      cls: 'ov-end-again',
      onClick: async () => {
        again.disabled = true;
        try {
          await this.hd.onAgain(end);
        } catch (e) {
          this.ctx.toast((e as Error).message || 'Could not start a new match.', 'error');
        } finally {
          again.disabled = false;
        }
      },
    });
    this.content.replaceChildren(
      h(
        'header',
        { class: 'ov-end-head' },
        h('p', { class: 'vx-kicker ov-end-kicker' }, `Match over · ${mapInfo(end.mapId).name} · ${modeInfo(end.mode).name}`),
        h('h2', { class: 'ui-display ov-end-title', id: titleId, 'data-tone': tone, tabindex: '-1', testid: 'end-headline' }, headline),
        h('p', { class: 'ov-end-winner', testid: 'end-winner' }, end.winner?.isYou ? icon('check') : null, winnerText),
      ),
      callouts,
      h('section', { class: 'ui-region', 'aria-label': 'Player stats' }, h('h3', { class: 'ui-region-title' }, 'Players'), table),
      h(
        'div',
        { class: 'ov-end-actions' },
        again,
        button({ label: 'Forge a new weapon', icon: 'anvil', variant: 'primary', size: 'lg', testid: 'end-forge', onClick: () => this.hd.onForge() }),
        button({ label: 'Change loadout', icon: 'grid', testid: 'end-loadout', onClick: () => this.hd.onLoadout() }),
        button({ label: 'Back to menu', icon: 'back', variant: 'ghost', testid: 'end-menu', onClick: () => this.hd.onMenu() }),
      ),
    );
    this.el.setAttribute('aria-labelledby', titleId);
    this.el.removeAttribute('aria-label');
    this.el.toggleAttribute('data-stagger', !this.shownOnce);
    this.shownOnce = true;
    this.el.hidden = false;
    this.el.scrollTop = 0;
    again.focus({ preventScroll: true });
  }

  hide(): void {
    this.el.hidden = true;
    this.current = null;
  }
}
