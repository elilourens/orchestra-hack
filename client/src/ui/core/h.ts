export type Child = Node | string | number | null | undefined | false | Child[];

export interface Attrs {
  class?: string | undefined;
  testid?: string | undefined;
  style?: string | undefined;
  dataset?: Record<string, string> | undefined;
  [key: string]: unknown;
}

const PROPS = new Set(['value', 'checked', 'disabled', 'hidden', 'selected', 'indeterminate', 'multiple', 'readOnly', 'inert', 'open']);

function append(parent: Node, kid: Child): void {
  if (kid === null || kid === undefined || kid === false) return;
  if (Array.isArray(kid)) {
    for (const k of kid) append(parent, k);
    return;
  }
  parent.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || (v === false && !PROPS.has(key))) continue;
      if (key === 'class') el.className = String(v);
      else if (key === 'testid') el.dataset.testid = String(v);
      else if (key === 'style') el.setAttribute('style', String(v));
      else if (key === 'dataset') Object.assign(el.dataset, v);
      else if (key.startsWith('on') && typeof v === 'function') el.addEventListener(key.slice(2).toLowerCase(), v as EventListener);
      else if (PROPS.has(key)) (el as unknown as Record<string, unknown>)[key] = v;
      else el.setAttribute(key, v === true ? '' : String(v));
    }
  }
  for (const k of kids) append(el, k);
  return el;
}

export function svg(markup: string, cls = 'ui-icon'): SVGSVGElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = markup.trim();
  const node = tpl.content.firstElementChild as SVGSVGElement;
  node.setAttribute('class', cls);
  node.setAttribute('aria-hidden', 'true');
  node.setAttribute('focusable', 'false');
  return node;
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function setText(el: Element, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

let idSeq = 0;
export function uid(prefix = 'ui'): string {
  idSeq += 1;
  return `${prefix}-${idSeq}`;
}
