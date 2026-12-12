import { ForgeProgress, type ForgeStepId } from '../../ui/components/forge-progress.ts';

const CSS = `
.crate-ov { position: fixed; inset: 0; pointer-events: none; z-index: 40; font-family: var(--font-ui, ui-sans-serif, system-ui, sans-serif); }
.crate-ov-prompt { position: absolute; left: 50%; top: 60%; transform: translate(-50%, 0); padding: 8px 16px; border-radius: 999px; background: rgba(14, 8, 5, 0.78); border: 1px solid rgba(255, 140, 60, 0.55); color: #ffe2c4; font-size: 15px; font-weight: 600; letter-spacing: 0.02em; white-space: nowrap; box-shadow: 0 0 24px rgba(255, 110, 30, 0.25); transition: opacity 160ms ease; }
.crate-ov-prompt[data-tone="warn"] { border-color: rgba(255, 90, 70, 0.6); color: #ffc9bd; }
.crate-ov-prompt kbd { display: inline-block; min-width: 1.6em; margin-right: 8px; padding: 0 6px; border-radius: 6px; background: #ff8a3d; color: #1a0d05; font: inherit; text-align: center; }
.crate-ov-toast { position: absolute; left: 50%; top: 16%; transform: translate(-50%, -8px); max-width: min(720px, 86vw); padding: 8px 16px; border-radius: 14px; background: rgba(14, 8, 5, 0.86); border: 1px solid rgba(102, 255, 217, 0.45); color: #dffdf6; font-size: 16px; line-height: 1.4; text-align: center; opacity: 0; transition: opacity 200ms ease, transform 200ms ease; }
.crate-ov-toast[data-show] { opacity: 1; transform: translate(-50%, 0); }
.crate-ov-forge { position: absolute; left: 50%; bottom: 24%; transform: translateX(-50%); width: min(440px, 80vw); padding: 8px 16px; border-radius: 14px; background: rgba(14, 8, 5, 0.72); border: 1px solid rgba(255, 140, 60, 0.35); color: #ffe2c4; font-size: 13px; }
.crate-ov-forge[hidden] { display: none; }
.crate-ov-stage { display: block; margin-bottom: 8px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
`;

export const CRATE_STEP: Readonly<Record<string, ForgeStepId | null>> = {
  opening: null,
  concept: 'concept',
  queued: 'queued',
  in_progress: 'in_progress',
  download: 'download',
  done: 'done',
};

export class CrateOverlay {
  readonly root: HTMLElement;
  readonly progress: ForgeProgress;
  private readonly prompt: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly forge: HTMLElement;
  private readonly stage: HTMLElement;
  private toastUntil = 0;
  private promptKey = '';

  constructor(parent: HTMLElement = document.body) {
    if (!document.getElementById('crate-ov-style')) {
      const st = document.createElement('style');
      st.id = 'crate-ov-style';
      st.textContent = CSS;
      document.head.append(st);
    }
    this.root = document.createElement('div');
    this.root.className = 'crate-ov';
    this.root.dataset.testid = 'crate-overlay';
    this.prompt = document.createElement('div');
    this.prompt.className = 'crate-ov-prompt';
    this.prompt.dataset.testid = 'crate-prompt';
    this.prompt.hidden = true;
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'crate-ov-toast';
    this.toastEl.dataset.testid = 'crate-toast';
    this.toastEl.setAttribute('role', 'status');
    this.toastEl.setAttribute('aria-live', 'polite');
    this.forge = document.createElement('div');
    this.forge.className = 'crate-ov-forge';
    this.forge.hidden = true;
    this.stage = document.createElement('span');
    this.stage.className = 'crate-ov-stage';
    this.stage.dataset.testid = 'crate-stage';
    this.progress = new ForgeProgress({ testid: 'crate-progress', label: 'Forge Crate progress', compact: true });
    this.forge.append(this.stage, this.progress.el);
    this.root.append(this.prompt, this.toastEl, this.forge);
    parent.append(this.root);
  }

  setPrompt(key: string, text: string, tone: 'ok' | 'warn' = 'ok'): void {
    const k = `${key}|${text}|${tone}`;
    if (k === this.promptKey) return;
    this.promptKey = k;
    if (!text) {
      this.prompt.hidden = true;
      return;
    }
    this.prompt.hidden = false;
    this.prompt.dataset.tone = tone;
    this.prompt.replaceChildren();
    if (key) {
      const kbd = document.createElement('kbd');
      kbd.textContent = key;
      this.prompt.append(kbd);
    }
    this.prompt.append(document.createTextNode(text));
  }

  toast(text: string, ms = 6000): void {
    this.toastEl.textContent = text;
    this.toastEl.toggleAttribute('data-show', true);
    this.toastUntil = performance.now() + ms;
  }

  get toastText(): string {
    return this.toastEl.hasAttribute('data-show') ? (this.toastEl.textContent ?? '') : '';
  }

  showForge(on: boolean): void {
    if (this.forge.hidden === !on) return;
    this.forge.hidden = !on;
    if (on) {
      this.progress.reset();
      this.progress.start();
    } else this.progress.reset();
  }

  setStage(stage: string, label: string): void {
    this.forge.dataset.stage = stage;
    this.stage.dataset.stage = stage;
    if (this.stage.textContent !== label) this.stage.textContent = label;
    const step = CRATE_STEP[stage];
    if (stage === 'done') this.progress.finish();
    else if (step) this.progress.setStep(step);
  }

  update(now: number): void {
    if (this.toastUntil && now > this.toastUntil) {
      this.toastUntil = 0;
      this.toastEl.toggleAttribute('data-show', false);
    }
  }

  dispose(): void {
    this.progress.destroy();
    this.root.remove();
  }
}
