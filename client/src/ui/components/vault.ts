import { h, type Child } from '../core/h.ts';

const COND = '900 100px "Big Shoulders Display", "Arial Narrow", Impact, sans-serif';
let measureCtx: CanvasRenderingContext2D | null = null;
const fitQueue = new Set<HTMLElement>();
let fontsReady = false;

function measureEm(text: string): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return Math.max(1, text.length * 0.42);
  measureCtx.font = COND;
  return Math.max(0.6, measureCtx.measureText(text.toUpperCase()).width / 100);
}

export function fitFigure(el: HTMLElement): void {
  const apply = () => el.style.setProperty('--em', (measureEm(el.textContent ?? '') * 1.02).toFixed(3));
  apply();
  if (fontsReady || typeof document.fonts === 'undefined') return;
  fitQueue.add(el);
  if (fitQueue.size === 1) {
    void document.fonts.load(COND).then(() => {
      fontsReady = true;
      for (const e of fitQueue) e.style.setProperty('--em', (measureEm(e.textContent ?? '') * 1.02).toFixed(3));
      fitQueue.clear();
    });
  }
}

const ARROW = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function arrow(): SVGElement {
  const t = document.createElement('template');
  t.innerHTML = ARROW;
  return t.content.firstElementChild as SVGElement;
}

export function ctaButton(o: { label: Child; testid: string; size?: 'hero'; tone?: string; onClick: (e: MouseEvent) => void; cls?: string }): HTMLButtonElement {
  const b = h('button', { type: 'button', class: `vx-cta${o.cls ? ` ${o.cls}` : ''}`, testid: o.testid, 'data-size': o.size, style: o.tone ? `--vx-accent: ${o.tone}` : undefined, onclick: o.onClick }, o.label);
  b.append(arrow());
  return b;
}

export interface ActContent {
  index: string;
  side: string;
  figure: string;
  unit?: string;
  cap: string;
}

function actBody(c: ActContent): Child[] {
  const num = h('span', { class: 'vx-act-num' }, c.figure);
  fitFigure(num);
  return [
    h('span', { class: 'vx-act-top' }, h('b', null, c.index), h('span', null, c.side)),
    num,
    c.unit ? h('span', { class: 'vx-act-unit' }, c.unit) : null,
    h('span', { class: 'vx-act-cap' }, c.cap),
  ];
}

export function actAction(o: ActContent & { testid: string; tone?: string; label: string; onClick: (e: MouseEvent) => void }): HTMLButtonElement {
  return h('button', { type: 'button', class: 'vx-act', 'data-kind': 'action', testid: o.testid, 'aria-label': o.label, style: o.tone ? `--vx-tone: ${o.tone}` : undefined, onclick: o.onClick }, ...actBody(o));
}

export interface ActGroup<T extends string> {
  el: HTMLElement;
  get(): T;
  set(v: T): void;
  setCap(v: T, cap: string): void;
}

export function actGroup<T extends string>(o: { label: string; testid: string; value: T; tone?: string; cls?: string; options: readonly (ActContent & { value: T; label: string })[]; onChange: (v: T) => void }): ActGroup<T> {
  let cur = o.value;
  const btns = new Map<T, HTMLButtonElement>();
  const caps = new Map<T, HTMLElement>();
  const el = h('div', { class: `vx-acts${o.cls ? ` ${o.cls}` : ''}`, role: 'radiogroup', 'aria-label': o.label, testid: o.testid, style: `--n: ${o.options.length}${o.tone ? `; --vx-tone: ${o.tone}` : ''}` });
  const sync = (pulse: boolean) => {
    for (const [v, b] of btns) {
      const on = v === cur;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      b.querySelector('.vx-act-prog')?.remove();
      if (on) b.append(h('i', { class: 'vx-act-prog', 'aria-hidden': 'true', 'data-still': pulse ? null : '' }));
    }
  };
  const choose = (v: T, focus: boolean) => {
    if (v === cur) return;
    cur = v;
    sync(true);
    if (focus) btns.get(v)?.focus();
    o.onChange(v);
  };
  o.options.forEach((opt, i) => {
    const body = actBody(opt);
    const b = h('button', { type: 'button', role: 'radio', class: 'vx-act', testid: `${o.testid}-${opt.value}`, 'aria-label': opt.label, onclick: () => choose(opt.value, false) }, ...body);
    b.addEventListener('keydown', e => {
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      choose(o.options[(i + dir + o.options.length) % o.options.length]!.value, true);
    });
    btns.set(opt.value, b);
    caps.set(opt.value, b.querySelector<HTMLElement>('.vx-act-cap')!);
    el.append(b);
  });
  sync(false);
  return {
    el,
    get: () => cur,
    set(v) {
      if (v === cur) return;
      cur = v;
      sync(false);
    },
    setCap(v, cap) {
      const c = caps.get(v);
      if (c) c.textContent = cap;
    },
  };
}

export function promptChips(o: { items: readonly string[]; label: string; testid: string; onPick: (v: string, i: number) => void }): HTMLElement {
  const el = h('div', { class: 'vx-chips', role: 'group', 'aria-label': o.label, testid: o.testid });
  o.items.forEach((t, i) => {
    el.append(
      h(
        'button',
        {
          type: 'button',
          testid: `${o.testid}-${i + 1}`,
          'aria-pressed': 'false',
          onclick: (e: MouseEvent) => {
            for (const b of el.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === e.currentTarget));
            o.onPick(t, i);
          },
        },
        t,
      ),
    );
  });
  return el;
}

const PAW = '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><ellipse cx="12" cy="15.5" rx="4.6" ry="3.8"/><ellipse cx="6.2" cy="10.6" rx="1.9" ry="2.4"/><ellipse cx="17.8" cy="10.6" rx="1.9" ry="2.4"/><ellipse cx="9.4" cy="6.6" rx="1.8" ry="2.3"/><ellipse cx="14.6" cy="6.6" rx="1.8" ry="2.3"/></g></svg>';

export function faceCount(o: { testid: string; label: (n: number) => string; me: () => string }): { el: HTMLElement; set(n: number): void } {
  const el = h('span', { class: 'vx-faces', role: 'img', testid: o.testid });
  const set = (n: number) => {
    const shown = Math.max(1, Math.min(5, n));
    const kids: Node[] = [];
    const me = o.me().trim();
    kids.push(h('span', { class: 'vx-face', 'data-me': '' }, (me[0] ?? '?').toUpperCase() + (me.split(/\s+/)[1]?.[0] ?? me[1] ?? '').toUpperCase()));
    for (let i = 1; i < shown; i++) {
      const f = h('span', { class: 'vx-face' });
      f.innerHTML = PAW;
      kids.push(f);
    }
    if (n > shown) kids.push(h('span', { class: 'vx-faces-more' }, `+${n - shown}`));
    el.replaceChildren(...kids);
    el.setAttribute('aria-label', o.label(n));
  };
  return { el, set };
}

export function note(label: Child, o: { testid?: string; tone?: string } = {}): HTMLElement {
  return h('p', { class: 'vx-note', testid: o.testid, style: o.tone ? `--vx-tone: ${o.tone}` : undefined }, h('i', { 'aria-hidden': 'true' }), label);
}

export function kicker(n: string, label: Child, o: { id?: string; tag?: 'h2' | 'h3' | 'p' } = {}): HTMLElement {
  return h(o.tag ?? 'h2', { class: 'vx-kicker', id: o.id }, h('b', null, n), label);
}
