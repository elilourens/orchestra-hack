import type { GenerateResult } from '@oh/shared';
import { h } from '../core/h.ts';
import { keyLabel } from '../core/settings.ts';
import type { UiContext } from '../context.ts';
import { alertBox, button, chip, doneCard, type PromptInput, promptInput } from '../components/kit.ts';
import { ctaButton, kicker, promptChips } from '../components/vault.ts';
import { ForgeProgress, HoloFrame } from '../components/forge-progress.ts';
import { buildPlaceholderWeapon, Preview } from '../three/preview.ts';
import { CLASS_LABELS } from './forgeStats.ts';
import { FORGE_SUGGESTIONS } from './forgeStages.ts';
import type { ForgeJob, JobState } from './forgeJob.ts';

const PAUSE_SUGGESTIONS = FORGE_SUGGESTIONS.slice(0, 3);

export class PauseForge {
  readonly el: HTMLElement;
  private readonly ctx: UiContext;
  private readonly job: ForgeJob;
  private readonly prompt: PromptInput;
  private readonly body: HTMLElement;
  private readonly chips: HTMLElement;
  private readonly plate: HTMLElement;
  private readonly kbd: HTMLElement;
  private readonly status: HTMLElement;
  private readonly progress = new ForgeProgress({ testid: 'pause-forge-progress', kind: 'weapon', compact: true, label: 'Forge progress' });
  private readonly conceptImg: HTMLImageElement = h('img', { class: 'ov-forge-concept-img', alt: 'Concept sketch of the weapon', testid: 'pause-forge-concept', decoding: 'async' });
  private readonly concept = h('div', { class: 'ov-forge-concept', hidden: true }, this.conceptImg);
  private holo: HoloFrame | null = null;
  private preview: Preview | null = null;
  private previewFor: GenerateResult | null = null;
  private visible = false;
  private lastPhase: JobState['phase'] | null = null;
  private readonly onResume: () => void;

  constructor(ctx: UiContext, job: ForgeJob, onResume: () => void) {
    this.ctx = ctx;
    this.job = job;
    this.onResume = onResume;
    this.prompt = promptInput({
      id: 'pause-forge-prompt',
      label: 'Describe a weapon to forge',
      placeholder: 'A crossbow that fires cold espresso',
      testid: 'pause-forge-prompt',
      sendTestid: 'pause-forge-submit',
      sendLabel: 'Forge it',
      rows: 2,
      onSubmit: v => void this.job.start(v),
    });
    this.prompt.el.classList.add('ui-forge-prompt');
    this.chips = promptChips({
      items: PAUSE_SUGGESTIONS,
      label: 'Suggestions',
      testid: 'pause-forge-suggestion',
      onPick: t => {
        this.prompt.set(t);
        this.prompt.field.focus();
      },
    });
    this.plate = h(
      'div',
      { class: 'vx-plate ui-forge-plate ov-forge-plate' },
      this.prompt.el,
      h('p', { class: 'ui-forge-hint' }, 'The match keeps running while it forges. ', h('span', { class: 'ui-forge-keys' }, h('kbd', { class: 'vx-key' }, 'Enter'), ' to forge')),
      this.chips,
    );
    this.kbd = h('kbd', { class: 'vx-key', title: 'Shortcut in a match' }, keyLabel(ctx.settings.get().keys.forge));
    ctx.settings.value.subscribe(s => {
      this.kbd.textContent = keyLabel(s.keys.forge);
    });
    this.status = h('p', { class: 'ov-forge-status', testid: 'pause-forge-status', 'aria-live': 'polite' });
    this.body = h('div', { class: 'ov-forge-body' });
    this.el = h(
      'section',
      { class: 'ov-forge', testid: 'pause-forge', 'aria-labelledby': 'pause-forge-title' },
      h('header', { class: 'ov-forge-head' }, kicker('05', 'Forge a weapon', { id: 'pause-forge-title', tag: 'h3' }), this.kbd),
      this.body,
    );
    job.state.subscribe(s => this.render(s));
  }

  focusPrompt(): void {
    if (this.job.get().phase === 'idle' || this.job.get().phase === 'error') this.prompt.field.focus();
  }

  setVisible(v: boolean): void {
    this.visible = v;
    if (!v) this.stopPreview();
    else this.render(this.job.get());
  }

  private stopPreview(): void {
    this.preview?.stop();
  }

  private showPreview(r: GenerateResult): HTMLElement {
    if (!this.preview) this.preview = new Preview({ label: 'Forged weapon preview', testid: 'pause-forge-preview', defaultYaw: Math.PI / 2 - 0.35, defaultPitch: 0.2, turntable: !this.ctx.reducedMotion() });
    const p = this.preview;
    if (this.previewFor !== r) {
      this.previewFor = r;
      p.setObject(buildPlaceholderWeapon(r.stats.weaponClass));
      if (r.glbUrl) {
        p.loadGlb(this.ctx.bridge.assetUrl(r.glbUrl))
          .then(obj => {
            if (this.previewFor === r) p.setObject(obj);
          })
          .catch(() => undefined);
      }
    }
    if (this.visible) p.start();
    if (!this.holo) this.holo = new HoloFrame(p.el, { reducedMotion: () => this.ctx.reducedMotion() });
    return h('div', { class: 'ov-forge-preview' }, this.holo.el);
  }

  private syncProgress(s: JobState, phaseChanged: boolean): void {
    if (s.phase === 'forging') {
      if (phaseChanged || this.progress.status !== 'running') this.progress.start();
      if (s.step && s.step !== 'done') this.progress.setStep(s.step);
      this.status.textContent = s.status;
      if (s.concept && this.conceptImg.getAttribute('src') !== s.concept) this.conceptImg.src = s.concept;
      this.concept.hidden = !s.concept;
    } else if (s.phase === 'error') this.progress.fail();
    else if (s.phase === 'idle') this.progress.reset();
    else this.progress.finish();
  }

  private render(s: JobState): void {
    const phaseChanged = s.phase !== this.lastPhase;
    const wasForging = this.lastPhase === 'forging';
    this.lastPhase = s.phase;
    this.syncProgress(s, phaseChanged);
    if (!phaseChanged && s.phase === 'forging') return;
    if (phaseChanged && s.phase !== 'forging') {
      this.conceptImg.removeAttribute('src');
      this.concept.hidden = true;
    }
    if (s.phase !== 'ready' && s.phase !== 'equipping') this.stopPreview();
    if (s.phase === 'idle') {
      this.prompt.set(s.prompt);
      for (const b of this.chips.querySelectorAll('button')) b.setAttribute('aria-pressed', 'false');
      this.body.replaceChildren(this.plate);
      return;
    }
    if (s.phase === 'forging') {
      this.body.replaceChildren(
        h('div', { class: 'ov-forge-working' }, this.concept, h('p', { class: 'ov-forge-prompt', testid: 'pause-forge-working' }, `“${s.prompt}”`)),
        h('div', { class: 'ui-forge-progress ov-forge-progress' }, this.progress.el, this.status),
        h(
          'div',
          { class: 'ui-row' },
          button({ label: 'Keep playing', icon: 'play', variant: 'primary', testid: 'pause-forge-resume', onClick: () => this.onResume() }),
          button({ label: 'Cancel', icon: 'stop', variant: 'ghost', testid: 'pause-forge-cancel', onClick: () => this.job.cancel() }),
        ),
      );
      return;
    }
    if (s.phase === 'ready' || s.phase === 'equipping') {
      const r = s.result!;
      const equip = ctaButton({ label: s.phase === 'equipping' ? 'Equipping…' : 'Equip now', testid: 'pause-forge-equip', cls: 'ui-forge-equip', onClick: () => void this.equip() });
      equip.disabled = s.phase === 'equipping';
      const frame = this.showPreview(r);
      if (phaseChanged && wasForging && s.phase === 'ready') void this.holo?.reveal();
      this.body.replaceChildren(
        frame,
        h(
          'div',
          { class: 'ov-forge-result' },
          h('p', { class: 'ov-forge-name ui-forge-weaponname', testid: 'pause-forge-name' }, r.stats.name),
          h('div', { class: 'ui-row ov-forge-chips', 'data-gap': '1' }, chip(CLASS_LABELS[r.stats.weaponClass], 'accent'), chip(r.stats.auto ? 'Automatic' : 'Semi-auto'), r.cached ? chip('Cached', 'warn') : null),
        ),
        h('div', { class: 'ui-row ov-forge-actions' }, equip, button({ label: 'Discard', icon: 'trash', variant: 'ghost', testid: 'pause-forge-discard', disabled: s.phase === 'equipping', onClick: () => this.job.reset() })),
      );
      return;
    }
    if (s.phase === 'equipped') {
      const w = s.weapon!;
      this.body.replaceChildren(
        doneCard({
          testid: 'pause-forge-done',
          title: `${w.name} equipped`,
          body: 'It is your primary weapon now and in your inventory.',
          actions: [
            button({ label: 'Forge another', icon: 'plus', variant: 'ghost', testid: 'pause-forge-new', onClick: () => this.again() }),
            button({ label: 'Resume', icon: 'play', variant: 'accent', testid: 'pause-forge-done-resume', onClick: () => this.onResume() }),
          ],
        }),
      );
      return;
    }
    this.body.replaceChildren(
      alertBox(s.error || 'The forge failed.', { label: 'Try again', testid: 'pause-forge-retry', onClick: () => void this.job.start(s.prompt) }, 'pause-forge-error'),
      button({ label: 'Edit the prompt', icon: 'refresh', variant: 'ghost', testid: 'pause-forge-edit', onClick: () => this.again() }),
    );
  }

  private again(): void {
    const prompt = this.job.get().prompt;
    this.job.reset();
    this.prompt.set(prompt);
    this.prompt.field.focus();
  }

  private async equip(): Promise<void> {
    try {
      await this.job.equip();
    } catch (e) {
      this.ctx.toast((e as Error).message || 'Could not equip that weapon.', 'error');
    }
  }
}
