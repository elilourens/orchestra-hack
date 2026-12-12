import { type Child, cx, h, svg, uid } from '../core/h.ts';
import { ICONS, type IconName } from './icons.ts';

export function icon(name: IconName, cls?: string): SVGSVGElement {
  return svg(ICONS[name], cx('ui-icon', cls));
}

export interface ButtonOpts {
  label: Child;
  testid: string;
  onClick?: (e: MouseEvent) => void;
  variant?: 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  trail?: IconName;
  block?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  kbd?: string;
  type?: 'button' | 'submit';
  cls?: string;
}

export function button(o: ButtonOpts): HTMLButtonElement {
  return h(
    'button',
    {
      type: o.type ?? 'button',
      class: cx('ui-btn', o.cls),
      testid: o.testid,
      'data-variant': o.variant ?? 'secondary',
      'data-size': o.size ?? 'md',
      'data-block': o.block ? '' : undefined,
      'data-trail': o.trail ? '' : undefined,
      disabled: o.disabled ?? false,
      'aria-label': o.ariaLabel,
      onclick: o.onClick,
    },
    o.icon ? icon(o.icon) : null,
    o.label,
    o.trail ? icon(o.trail, 'ui-btn-trail') : null,
    o.kbd ? h('span', { class: 'ui-kbd', 'aria-hidden': 'true' }, o.kbd) : null,
  );
}

export function iconButton(name: IconName, label: string, testid: string, onClick: (e: MouseEvent) => void, variant: ButtonOpts['variant'] = 'ghost'): HTMLButtonElement {
  return button({ label: null, icon: name, ariaLabel: label, testid, onClick, variant });
}

export function region(title: string | null, ...kids: Child[]): HTMLElement {
  const id = uid('region');
  return h(
    'section',
    { class: 'ui-region', 'aria-labelledby': title ? id : undefined },
    title ? h('h3', { class: 'ui-region-title', id }, title) : null,
    ...kids,
  );
}

export interface SegOption<T extends string> {
  value: T;
  label: Child;
}

export interface Segmented<T extends string> {
  el: HTMLElement;
  set(v: T): void;
  get(): T;
}

export function segmented<T extends string>(o: { label: string; options: readonly SegOption<T>[]; value: T; testid: string; onChange: (v: T) => void; cls?: string }): Segmented<T> {
  let cur = o.value;
  const btns = new Map<T, HTMLButtonElement>();
  const el = h('div', { class: cx('ui-seg', o.cls), role: 'radiogroup', 'aria-label': o.label, testid: o.testid, style: `--n: ${o.options.length}` }, h('span', { class: 'ui-seg-thumb', 'aria-hidden': 'true' }));
  const sync = () => {
    for (const [v, b] of btns) {
      b.setAttribute('aria-checked', String(v === cur));
      b.tabIndex = v === cur ? 0 : -1;
    }
    el.style.setProperty('--at', String(Math.max(0, o.options.findIndex(x => x.value === cur))));
  };
  const choose = (v: T, focus: boolean) => {
    if (v !== cur) {
      cur = v;
      sync();
      o.onChange(v);
    }
    if (focus) btns.get(v)?.focus();
  };
  o.options.forEach((opt, i) => {
    const b = h('button', { type: 'button', role: 'radio', testid: `${o.testid}-${opt.value}`, onclick: () => choose(opt.value, false) }, opt.label);
    b.addEventListener('keydown', e => {
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      const next = o.options[(i + dir + o.options.length) % o.options.length]!;
      choose(next.value, true);
    });
    btns.set(opt.value, b);
    el.append(b);
  });
  sync();
  return {
    el,
    get: () => cur,
    set: v => {
      cur = v;
      sync();
    },
  };
}

export function choiceGroup<T extends string>(o: { label: string; options: readonly { value: T; title: string; body: string; extra?: Child }[]; value: T; testid: string; onChange: (v: T) => void }): Segmented<T> {
  let cur = o.value;
  const btns = new Map<T, HTMLButtonElement>();
  const el = h('div', { class: 'ui-cards', role: 'radiogroup', 'aria-label': o.label, testid: o.testid });
  const sync = () => {
    for (const [v, b] of btns) {
      b.setAttribute('aria-checked', String(v === cur));
      b.tabIndex = v === cur ? 0 : -1;
    }
  };
  o.options.forEach((opt, i) => {
    const b = h(
      'button',
      {
        type: 'button',
        role: 'radio',
        class: 'ui-choice',
        testid: `${o.testid}-${opt.value}`,
        onclick: () => {
          if (cur === opt.value) return;
          cur = opt.value;
          sync();
          o.onChange(cur);
        },
      },
      h('span', { class: 'ui-choice-title' }, opt.title),
      h('span', { class: 'ui-choice-body' }, opt.body),
      opt.extra ?? null,
    );
    b.addEventListener('keydown', e => {
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      const next = o.options[(i + dir + o.options.length) % o.options.length]!;
      cur = next.value;
      sync();
      o.onChange(cur);
      btns.get(cur)?.focus();
    });
    btns.set(opt.value, b);
    el.append(b);
  });
  sync();
  return {
    el,
    get: () => cur,
    set: v => {
      cur = v;
      sync();
    },
  };
}

export function switchControl(o: { label: string; value: boolean; testid: string; onChange: (v: boolean) => void }): HTMLButtonElement {
  const b = h('button', { type: 'button', role: 'switch', class: 'ui-switch', testid: o.testid, 'aria-checked': String(o.value) }, h('span', { class: 'ui-switch-track', 'aria-hidden': 'true' }), h('span', null, o.label));
  b.addEventListener('click', () => {
    const next = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(next));
    o.onChange(next);
  });
  return b;
}

export function slider(o: { label: string; min: number; max: number; step: number; value: number; testid: string; format?: (v: number) => string; onChange: (v: number) => void }): HTMLElement {
  const id = uid('slider');
  const fmt = o.format ?? (v => String(v));
  const out = h('output', { for: id }, fmt(o.value));
  const input = h('input', { id, type: 'range', min: String(o.min), max: String(o.max), step: String(o.step), value: String(o.value), testid: o.testid });
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = fmt(v);
    o.onChange(v);
  });
  return h('div', { class: 'ui-field' }, h('label', { class: 'ui-label', for: id }, o.label), h('div', { class: 'ui-slider' }, input, out));
}

export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const id = control.id || uid('field');
  control.id = id;
  return h('div', { class: 'ui-field' }, h('label', { class: 'ui-label', for: id }, label), control, hint ? h('span', { class: 'ui-hint' }, hint) : null);
}

export function chip(text: Child, tone?: 'accent' | 'ok' | 'warn' | 'brand' | 'danger', testid?: string): HTMLElement {
  return h('span', { class: 'ui-chip', 'data-tone': tone, testid }, text);
}

export function alertBox(message: string, retry: { label: string; testid: string; onClick: () => void } | null, testid = 'error-alert'): HTMLElement {
  return h(
    'div',
    { class: 'ui-alert', role: 'alert', testid },
    icon('alert'),
    h('p', { class: 'ui-alert-text' }, message),
    retry ? button({ label: retry.label, testid: retry.testid, onClick: retry.onClick, variant: 'primary', icon: 'refresh' }) : null,
  );
}

export function emptyState(title: string, body: string, action: HTMLElement | null, testid?: string): HTMLElement {
  return h('div', { class: 'ui-empty', testid }, h('p', { class: 'ui-display', style: 'font-size: var(--fs-lg)' }, title), h('p', null, body), action);
}

export interface Tabs<T extends string> {
  el: HTMLElement;
  panel: HTMLElement;
  select(v: T): void;
}

export function tabs<T extends string>(o: { label: string; items: readonly { value: T; label: string }[]; value: T; testid: string; render: (v: T) => HTMLElement }): Tabs<T> {
  const panelId = uid('tabpanel');
  const line = h('span', { class: 'ui-tabs-line', 'aria-hidden': 'true' });
  const tabsEl = h('div', { class: 'ui-tabs', role: 'tablist', 'aria-label': o.label, testid: o.testid }, line);
  const place = () => {
    const b = btns.get(cur);
    if (!b || !b.offsetWidth) return;
    const w = Math.min(64, b.offsetWidth);
    line.style.width = `${w}px`;
    line.style.transform = `translateX(${b.offsetLeft + (b.offsetWidth - w) / 2}px)`;
  };
  new ResizeObserver(place).observe(tabsEl);
  const panel = h('div', { role: 'tabpanel', id: panelId, tabindex: '0', class: 'ui-tabpanel' });
  const btns = new Map<T, HTMLButtonElement>();
  let cur = o.value;
  const select = (v: T, focus = false) => {
    cur = v;
    for (const [k, b] of btns) {
      b.setAttribute('aria-selected', String(k === v));
      b.tabIndex = k === v ? 0 : -1;
    }
    panel.replaceChildren(o.render(v));
    panel.setAttribute('aria-labelledby', btns.get(v)?.id ?? '');
    place();
    if (focus) btns.get(v)?.focus();
  };
  o.items.forEach((it, i) => {
    const b = h('button', { type: 'button', role: 'tab', id: uid('tab'), 'aria-controls': panelId, testid: `${o.testid}-${it.value}`, onclick: () => select(it.value) }, it.label);
    b.addEventListener('keydown', e => {
      const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      select(o.items[(i + dir + o.items.length) % o.items.length]!.value, true);
    });
    btns.set(it.value, b);
    tabsEl.append(b);
  });
  select(cur);
  return { el: h('div', { class: 'ui-stack', 'data-gap': '3' }, tabsEl, panel), panel, select: v => select(v) };
}

export function statBar(o: { label: string; value: number; display: string; lo: number; hi: number; bandLo: number; bandHi: number; avg?: number; tone?: 'good' | 'bad' | 'neutral'; testid?: string }): HTMLElement {
  const span = o.hi - o.lo || 1;
  const pct = (v: number) => Math.max(0, Math.min(1, (v - o.lo) / span));
  const fill = h('span', { class: 'ui-statbar-fill', style: `transform: scaleX(${pct(o.value).toFixed(3)})` });
  const band = h('span', { class: 'ui-statbar-band', style: `left: ${(pct(o.bandLo) * 100).toFixed(1)}%; right: ${((1 - pct(o.bandHi)) * 100).toFixed(1)}%` });
  const track = h('span', { class: 'ui-statbar-track', role: 'meter', 'aria-label': o.label, 'aria-valuemin': String(o.lo), 'aria-valuemax': String(o.hi), 'aria-valuenow': String(o.value), 'aria-valuetext': o.display }, band, fill);
  if (o.avg !== undefined) track.append(h('span', { class: 'ui-statbar-tick', style: `left: calc(${(pct(o.avg) * 100).toFixed(1)}% - 1px)` }));
  return h('div', { class: 'ui-statbar', 'data-tone': o.tone ?? 'neutral', testid: o.testid }, h('span', { class: 'ui-statbar-label ui-truncate' }, o.label), track, h('span', { class: 'ui-statbar-value' }, o.display));
}

export function segbar(count: number, testid?: string): { el: HTMLElement; set(done: number, active?: number): void } {
  const segs = Array.from({ length: count }, () => h('span', { class: 'ui-segbar-seg' }, h('i')));
  const el = h('div', { class: 'ui-segbar', testid, role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(count), 'aria-valuenow': '0' }, ...segs);
  return {
    el,
    set(done, active = -1) {
      segs.forEach((s, i) => {
        s.dataset.state = i < done ? 'done' : i === active ? 'active' : 'todo';
      });
      el.setAttribute('aria-valuenow', String(done));
    },
  };
}

export function faceStack(names: readonly string[], o: { max?: number; label: string; testid?: string; me?: string }): HTMLElement {
  const max = o.max ?? 5;
  const shown = names.slice(0, max);
  const more = names.length - shown.length;
  const faces = shown.map((n, i) => h('span', { class: 'ui-face', 'data-me': n === o.me ? '' : undefined, 'data-tone': String(toneOf(n)), style: `--i: ${i}`, title: n }, initialsOf(n)));
  return h('span', { class: 'ui-facestack', role: 'img', 'aria-label': o.label, testid: o.testid }, ...faces, more > 0 ? h('span', { class: 'ui-facestack-more' }, `+${more}`) : null);
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const a = parts[0]?.[0] ?? '?';
  const b = parts.length > 1 ? parts[parts.length - 1]![0] : parts[0]?.[1] ?? '';
  return (a + b).toUpperCase();
}

function toneOf(name: string): number {
  let x = 0;
  for (const c of name) x = (x * 31 + c.charCodeAt(0)) % 997;
  return x % 4;
}

export type StepState = 'todo' | 'active' | 'done' | 'error';

export function steps(items: readonly { id: string; label: string }[], testid: string): { el: HTMLElement; set(states: Record<string, StepState>): void } {
  const lis = new Map<string, HTMLElement>();
  const el = h('ol', { class: 'ui-steps', testid, 'aria-label': 'Progress' });
  for (const it of items) {
    const li = h('li', { class: 'ui-step', 'data-state': 'todo', testid: `${testid}-${it.id}` }, h('span', { class: 'ui-step-mark', 'aria-hidden': 'true' }), h('span', { class: 'ui-step-label' }, it.label));
    lis.set(it.id, li);
    el.append(li);
  }
  return {
    el,
    set(states) {
      for (const [id, li] of lis) {
        const s = states[id] ?? 'todo';
        li.dataset.state = s;
        if (s === 'active') li.setAttribute('aria-current', 'step');
        else li.removeAttribute('aria-current');
      }
    },
  };
}

export interface PromptInput {
  el: HTMLElement;
  field: HTMLTextAreaElement;
  send: HTMLButtonElement;
  value(): string;
  set(v: string): void;
  sync(): void;
}

export function promptInput(o: { id: string; label: string; placeholder: string; testid: string; sendTestid: string; sendLabel: string; min?: number; rows?: number; onSubmit: (v: string) => void }): PromptInput {
  const min = o.min ?? 3;
  const field = h('textarea', { class: 'ui-prompt-field', id: o.id, testid: o.testid, rows: String(o.rows ?? 1), maxlength: '400', placeholder: o.placeholder, spellcheck: 'true', 'aria-label': o.label });
  const send = h('button', { type: 'button', class: 'ui-prompt-send', testid: o.sendTestid, 'aria-label': o.sendLabel, title: o.sendLabel }, icon('up'));
  const el = h('div', { class: 'ui-prompt' }, field, send);
  const ready = () => field.value.trim().length >= min;
  const sync = () => {
    el.toggleAttribute('data-ready', ready());
    send.disabled = !ready();
  };
  const submit = () => {
    if (ready()) o.onSubmit(field.value.trim());
  };
  field.addEventListener('input', sync);
  field.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  send.addEventListener('click', submit);
  el.addEventListener('click', e => {
    if (e.target === el) field.focus();
  });
  sync();
  return {
    el,
    field,
    send,
    value: () => field.value.trim(),
    set(v) {
      field.value = v;
      sync();
    },
    sync,
  };
}

export function doneCard(o: { title: Child; body: Child; actions: HTMLElement[]; testid?: string }): HTMLElement {
  const mark = svg('<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="none" stroke-width="2"/><path d="M12.5 20.5l5 5 10-11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>', 'ui-done-mark');
  return h('div', { class: 'ui-done', role: 'status', testid: o.testid }, mark, h('p', { class: 'ui-done-title' }, o.title), h('p', { class: 'ui-done-body' }, o.body), h('div', { class: 'ui-done-actions' }, ...o.actions));
}
