import { h } from '../core/h.ts';
import { keyLabel } from '../core/settings.ts';
import type { UiContext } from '../context.ts';
import { icon, segbar } from '../components/kit.ts';
import { FORGE_STEPS } from '../components/forge-progress.ts';
import { type ForgeJob, jobProgress, type JobState } from './forgeJob.ts';

const EQUIPPED_LINGER_MS = 2600;

export class HudForge {
  readonly el: HTMLElement;
  private readonly ctx: UiContext;
  private readonly job: ForgeJob;
  private readonly title: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly bar = segbar(FORGE_STEPS.length, 'hud-forge-progress');
  private readonly action: HTMLButtonElement;
  private readonly actionLabel: HTMLElement;
  private readonly kbd: HTMLElement;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private suppressed = false;
  private onOpen: () => void = () => undefined;

  constructor(ctx: UiContext, job: ForgeJob) {
    this.ctx = ctx;
    this.job = job;
    this.title = h('span', { class: 'hud-forge-title ui-truncate' });
    this.detail = h('span', { class: 'hud-forge-detail ui-truncate', testid: 'hud-forge-detail' });
    this.kbd = h('span', { class: 'ui-kbd', 'aria-hidden': 'true' });
    this.actionLabel = h('span');
    this.action = h('button', { type: 'button', class: 'ui-btn hud-forge-action ui-interactive', 'data-variant': 'accent', 'data-size': 'sm', testid: 'hud-forge-equip', onclick: () => this.act() }, this.actionLabel, this.kbd);
    this.el = h(
      'div',
      { class: 'hud-forge', testid: 'hud-forge', role: 'status', 'aria-live': 'polite', hidden: true },
      h('span', { class: 'hud-forge-icon' }, icon('anvil')),
      h('div', { class: 'hud-forge-text' }, this.title, this.detail, this.bar.el),
      this.action,
    );
    ctx.settings.value.subscribe(s => {
      this.kbd.textContent = keyLabel(s.keys.forge);
    });
    job.state.subscribe(s => this.render(s));
  }

  setOpenHandler(fn: () => void): void {
    this.onOpen = fn;
  }

  setSuppressed(v: boolean): void {
    this.suppressed = v;
    this.render(this.job.get());
  }

  wantsKey(): boolean {
    return !this.el.hidden && this.job.get().phase === 'ready';
  }

  act(): void {
    const s = this.job.get();
    if (s.phase === 'ready') {
      this.job.equip().catch(e => this.ctx.toast((e as Error).message || 'Could not equip that weapon.', 'error'));
      return;
    }
    this.onOpen();
  }

  private render(s: JobState): void {
    if (this.hideTimer && s.phase !== 'equipped') {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    const p = jobProgress(s);
    this.bar.set(p.done, p.active);
    this.el.dataset.phase = s.phase;
    const show = !this.suppressed && s.phase !== 'idle';
    if (s.phase === 'forging') {
      this.title.textContent = 'Forging';
      this.detail.textContent = s.prompt;
      this.actionLabel.textContent = 'Open';
    } else if (s.phase === 'ready') {
      this.title.textContent = s.result?.stats.name ?? 'Weapon ready';
      this.detail.textContent = 'Ready to equip';
      this.actionLabel.textContent = 'Equip now';
    } else if (s.phase === 'equipping') {
      this.title.textContent = s.result?.stats.name ?? 'Weapon';
      this.detail.textContent = 'Equipping…';
      this.actionLabel.textContent = 'Equipping';
    } else if (s.phase === 'equipped') {
      this.title.textContent = s.weapon?.name ?? 'Weapon';
      this.detail.textContent = 'Equipped as your primary';
      this.actionLabel.textContent = 'Forge again';
      if (!this.hideTimer) {
        this.hideTimer = setTimeout(() => {
          this.hideTimer = null;
          this.el.hidden = true;
        }, EQUIPPED_LINGER_MS);
      }
    } else if (s.phase === 'error') {
      this.title.textContent = 'The forge failed';
      this.detail.textContent = s.error;
      this.actionLabel.textContent = 'Open';
    }
    this.action.disabled = s.phase === 'equipping';
    this.action.dataset.variant = s.phase === 'ready' ? 'accent' : 'secondary';
    if (s.phase === 'equipped' && !this.hideTimer) return;
    this.el.hidden = !show;
  }
}
