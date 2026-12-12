import { h } from '../core/h.ts';

export type ForgeKind = 'weapon' | 'character';

export const FORGE_STEPS = [
  { id: 'concept', label: 'Concept', weight: 0.14 },
  { id: 'upload', label: 'Upload', weight: 0.06 },
  { id: 'queued', label: 'Queue', weight: 0.08 },
  { id: 'in_progress', label: 'Printing', weight: 0.52 },
  { id: 'download', label: 'Download', weight: 0.06 },
  { id: 'optimize', label: 'Optimise', weight: 0.1 },
  { id: 'done', label: 'Done', weight: 0.04 },
] as const;

export type ForgeStepId = (typeof FORGE_STEPS)[number]['id'];

export type ForgeProgressState = 'idle' | 'running' | 'done' | 'error' | 'stopped';

export interface ForgeStepEvent {
  message: string;
  stage?: string;
}

const PRINT_ESTIMATE_MS: Record<ForgeKind, number> = { weapon: 32_000, character: 60_000 };
const SCRIPT_STAGES = new Set(['script', 'blender', 'checks', 'render', 'judge', 'revise']);

export function forgeStepIndex(id: ForgeStepId): number {
  return FORGE_STEPS.findIndex(s => s.id === id);
}

export function forgeStepOf(ev: ForgeStepEvent): ForgeStepId | null {
  const m = ev.message.toLowerCase().trim();
  if (ev.stage === 'done' || /^done\b/.test(m)) return 'done';
  if (/^fal upload|^uploading/.test(m)) return 'upload';
  if (/^fal queued|\bqueue \d/.test(m)) return 'queued';
  if (/^fal in_progress/.test(m)) return 'in_progress';
  if (/^fal (completed|download)/.test(m)) return 'download';
  if (/^fal postprocess/.test(m) || ev.stage === 'optimize' || /\btris\b|optimi|\bfit|hitbox|snap|normali|re-?cent/.test(m)) return 'optimize';
  if (ev.stage === 'concept' || /concept|paint/.test(m)) return 'concept';
  if (/generating with img3d/.test(m)) return 'upload';
  if ((ev.stage && SCRIPT_STAGES.has(ev.stage)) || /generating|asking|replied|assembl|mesh|sketch|stitch|outfit|tailor|silhouette|^(kit|bpy|primitives)\b/.test(m)) return 'in_progress';
  return null;
}

function pretty(message: string): string {
  const t = message.trim().replace(/\s+/g, ' ');
  return t ? t[0]!.toUpperCase() + t.slice(1) : '';
}

export function forgeStatusText(ev: ForgeStepEvent, kind: ForgeKind = 'weapon'): string {
  if (ev.stage === 'fallback') return pretty(ev.message);
  const id = forgeStepOf(ev);
  const m = ev.message.toLowerCase();
  switch (id) {
    case 'concept':
      return /painted/.test(m) ? 'Concept sketch ready. Sending it to the printer…' : 'Painting a concept sketch…';
    case 'upload':
      return 'Sending the sketch to the printer…';
    case 'queued': {
      const pos = /queue (\d+)/.exec(m)?.[1];
      return pos ? `Waiting in the print queue, position ${pos}…` : 'Waiting in the print queue…';
    }
    case 'in_progress':
      return kind === 'character' ? 'Tailoring the outfit…' : 'Printing the 3D model…';
    case 'download':
      return 'Downloading the model…';
    case 'optimize':
      return kind === 'character' ? 'Fitting it to the hitbox…' : 'Optimising and balancing…';
    case 'done':
      return 'Done.';
    default:
      return /^accepted$/.test(m) ? 'The forge accepted the prompt.' : pretty(ev.message);
  }
}

function prefersReduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface ForgeProgressOptions {
  testid: string;
  kind?: ForgeKind;
  label?: string;
  compact?: boolean;
  now?: () => number;
}

export class ForgeProgress {
  readonly el: HTMLElement;
  private readonly segs = new Map<ForgeStepId, { seg: HTMLElement; fill: HTMLElement; label: HTMLElement }>();
  private readonly caption: HTMLElement;
  private readonly now: () => number;
  private kind: ForgeKind;
  private state: ForgeProgressState = 'idle';
  private current = -1;
  private stepStarted = 0;
  private raf = 0;
  private lastPct = -1;
  private frac = 0;

  constructor(o: ForgeProgressOptions) {
    this.kind = o.kind ?? 'weapon';
    this.now = o.now ?? (() => performance.now());
    const bar = h('div', { class: 'ui-fp-bar', 'aria-hidden': 'true' });
    const labels = h('ol', { class: 'ui-fp-labels', 'aria-hidden': 'true' });
    for (const s of FORGE_STEPS) {
      const fill = h('i', { class: 'ui-fp-fill' });
      const seg = h('span', { class: 'ui-fp-seg', 'data-state': 'todo', testid: `${o.testid}-${s.id}` }, fill);
      const label = h('li', { class: 'ui-fp-label', 'data-state': 'todo' }, h('i', { class: 'ui-fp-mark' }), h('span', null, s.label));
      bar.append(seg);
      labels.append(label);
      this.segs.set(s.id, { seg, fill, label });
    }
    this.caption = h('span', { class: 'ui-fp-caption', 'aria-hidden': 'true' });
    this.el = h(
      'div',
      {
        class: 'ui-fp',
        testid: o.testid,
        role: 'progressbar',
        'aria-label': o.label ?? 'Forge progress',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': '0',
        'data-state': 'idle',
        'data-compact': o.compact ? '' : undefined,
      },
      bar,
      h('div', { class: 'ui-fp-meta' }, labels, this.caption),
    );
    this.paint();
  }

  get fraction(): number {
    return this.frac;
  }

  get step(): ForgeStepId | null {
    return this.current >= 0 ? FORGE_STEPS[this.current]!.id : null;
  }

  get status(): ForgeProgressState {
    return this.state;
  }

  setKind(kind: ForgeKind): void {
    this.kind = kind;
  }

  start(): void {
    this.state = 'running';
    this.current = 0;
    this.stepStarted = this.now();
    this.paint();
    this.loop();
  }

  update(ev: ForgeStepEvent): void {
    const id = forgeStepOf(ev);
    if (id) this.setStep(id);
  }

  setStep(id: ForgeStepId): void {
    if (this.state !== 'running') return;
    const i = forgeStepIndex(id);
    if (i <= this.current) return;
    this.current = i;
    this.stepStarted = this.now();
    this.paint();
  }

  finish(): void {
    this.state = 'done';
    this.current = FORGE_STEPS.length - 1;
    this.halt();
    this.paint();
  }

  fail(): void {
    if (this.state === 'idle') return;
    this.state = 'error';
    this.halt();
    this.paint();
  }

  stop(): void {
    if (this.state === 'idle') return;
    this.state = 'stopped';
    this.halt();
    this.paint();
  }

  reset(): void {
    this.state = 'idle';
    this.current = -1;
    this.halt();
    this.paint();
  }

  destroy(): void {
    this.halt();
  }

  tick(): void {
    this.paint();
  }

  private halt(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private loop(): void {
    this.halt();
    if (typeof requestAnimationFrame !== 'function') return;
    const step = () => {
      if (this.state !== 'running') {
        this.raf = 0;
        return;
      }
      this.paint();
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  private within(i: number): number {
    const elapsed = Math.max(0, this.now() - this.stepStarted);
    const id = FORGE_STEPS[i]!.id;
    if (id === 'in_progress') {
      const est = PRINT_ESTIMATE_MS[this.kind];
      return 0.92 * (1 - Math.exp((-2.3 * elapsed) / est));
    }
    return 0.6 * (1 - Math.exp(-elapsed / 1500));
  }

  private paint(): void {
    const running = this.state === 'running';
    let sum = 0;
    FORGE_STEPS.forEach((s, i) => {
      const parts = this.segs.get(s.id)!;
      let st: string;
      let fill: number;
      if (this.state === 'done' || i < this.current) {
        st = 'done';
        fill = 1;
      } else if (i === this.current && this.state !== 'idle') {
        st = this.state === 'error' ? 'error' : this.state === 'stopped' ? 'stopped' : 'active';
        fill = running ? this.within(i) : this.state === 'error' ? 1 : 0;
      } else {
        st = 'todo';
        fill = 0;
      }
      if (parts.seg.dataset.state !== st) {
        parts.seg.dataset.state = st;
        parts.label.dataset.state = st;
      }
      parts.fill.style.transform = `scaleX(${fill.toFixed(4)})`;
      if (st === 'done') sum += s.weight;
      else if (st === 'active') sum += s.weight * fill;
    });
    this.frac = this.state === 'done' ? 1 : this.state === 'idle' ? 0 : Math.min(0.97, sum);
    this.el.dataset.state = this.state;
    const pct = Math.round(this.frac * 100);
    if (pct !== this.lastPct) {
      this.lastPct = pct;
      this.el.setAttribute('aria-valuenow', String(pct));
    }
    const step = this.current >= 0 ? FORGE_STEPS[this.current]! : null;
    const n = FORGE_STEPS.length;
    const text =
      this.state === 'done'
        ? 'Done'
        : this.state === 'error'
          ? `Failed at ${step?.label.toLowerCase() ?? 'the start'}`
          : this.state === 'stopped'
            ? 'Stopped'
            : step
              ? `${step.label} · step ${this.current + 1} of ${n}`
              : 'Ready';
    if (this.caption.textContent !== text) {
      this.caption.textContent = text;
      this.el.setAttribute('aria-valuetext', text);
    }
  }
}

export interface HoloFrameOptions {
  testid?: string;
  conceptTestid?: string;
  conceptAlt?: string;
  reducedMotion?: () => boolean;
}

export class HoloFrame {
  readonly el: HTMLElement;
  private readonly content: HTMLElement;
  private readonly concept: HTMLImageElement;
  private readonly scan: HTMLElement;
  private readonly reduced: () => boolean;
  private anims: Animation[] = [];
  private conceptUrl: string | null = null;
  private revealToken = 0;

  constructor(content: HTMLElement, o: HoloFrameOptions = {}) {
    this.content = content;
    this.reduced = o.reducedMotion ?? prefersReduced;
    this.concept = h('img', { class: 'ui-holo-concept', alt: o.conceptAlt ?? 'Concept sketch', testid: o.conceptTestid, hidden: true, decoding: 'async' });
    this.scan = h('div', { class: 'ui-holo-scan', 'aria-hidden': 'true' });
    this.el = h('div', { class: 'ui-holo', testid: o.testid, 'data-printing': undefined }, h('div', { class: 'ui-holo-content' }, content), this.concept, this.scan);
    const interrupt = () => this.skip();
    this.el.addEventListener('pointerdown', interrupt);
    this.el.addEventListener('keydown', interrupt);
  }

  hasConcept(): boolean {
    return this.conceptUrl !== null;
  }

  setConcept(url: string | null): void {
    if (url === this.conceptUrl) return;
    this.conceptUrl = url;
    if (url) {
      this.concept.src = url;
      this.concept.hidden = false;
      this.concept.style.opacity = '';
      this.el.toggleAttribute('data-concept', true);
    } else {
      this.concept.removeAttribute('src');
      this.concept.hidden = true;
      this.el.toggleAttribute('data-concept', false);
    }
  }

  setPrinting(on: boolean): void {
    this.el.toggleAttribute('data-printing', on);
  }

  reveal(): Promise<void> {
    this.skip();
    this.setPrinting(false);
    const hadConcept = this.conceptUrl !== null;
    if (this.reduced() || typeof this.content.animate !== 'function') {
      this.finishReveal();
      return Promise.resolve();
    }
    const ms = 280;
    const easing = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
    this.el.toggleAttribute('data-revealing', true);
    const a = this.content.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)' }], { duration: ms, easing });
    const b = this.scan.animate([{ top: '0%', opacity: 1 }, { top: '100%', opacity: 0.2 }], { duration: ms, easing });
    const c = hadConcept ? this.concept.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing }) : null;
    this.anims = [a, b, ...(c ? [c] : [])];
    const my = ++this.revealToken;
    return a.finished.then(
      () => {
        if (my === this.revealToken && this.anims.length) {
          this.anims = [];
          this.finishReveal();
        }
      },
      () => undefined,
    );
  }

  skip(): void {
    if (!this.anims.length) return;
    const list = this.anims;
    this.anims = [];
    for (const a of list) {
      try {
        a.finish();
      } catch {
        a.cancel();
      }
    }
    this.finishReveal();
  }

  reset(): void {
    this.revealToken += 1;
    this.skip();
    this.setPrinting(false);
    this.setConcept(null);
  }

  private finishReveal(): void {
    this.el.toggleAttribute('data-revealing', false);
    this.setConcept(null);
  }
}
