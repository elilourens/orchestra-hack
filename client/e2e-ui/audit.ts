import { expect, type Page, test } from '@playwright/test';

export interface AllowRule {
  kind: string;
  a?: string;
  b?: string;
  why: string;
}

export interface AuditOptions {
  scope?: string;
  allow?: AllowRule[];
}

export interface AuditFinding {
  kind: string;
  a: string | null;
  b: string | null;
  detail: string;
  allowed: string | null;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function overlapAudit(opts: AuditOptions): AuditFinding[] {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const modals = [...document.querySelectorAll('dialog')].filter(d => d.open && d.matches(':modal'));
  const topModal = modals.length ? modals[modals.length - 1]! : null;
  const roots: Element[] = opts.scope ? [...document.querySelectorAll(opts.scope)] : topModal ? [topModal] : [document.body];
  const allow = opts.allow ?? [];
  const out: AuditFinding[] = [];
  const INTERACTIVE = 'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="radio"], [role="tab"], [role="switch"], [role="menuitemradio"], [tabindex]:not([tabindex="-1"])';
  const css = (e: Element) => getComputedStyle(e);
  const describe = (e: Element | null): string | null => {
    if (!e) return null;
    if (e === document.documentElement) return 'html';
    let s = e.tagName.toLowerCase();
    if (e.id) s += `#${e.id}`;
    const tid = e.getAttribute('data-testid');
    if (tid) s += `[data-testid=${tid}]`;
    const cls = [...e.classList].slice(0, 3);
    if (cls.length) s += `.${cls.join('.')}`;
    const t = (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 32);
    return t ? `${s} "${t}"` : s;
  };
  const decorative = (e: Element) => !!e.closest('[aria-hidden="true"]');
  const shown = (e: Element): boolean => {
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    if (css(e).visibility === 'hidden') return false;
    if (e.closest('dialog:not([open])')) return false;
    for (let a: Element | null = e; a && a !== document.documentElement; a = a.parentElement) {
      const c = css(a);
      if (c.display === 'none' || parseFloat(c.opacity) < 0.05) return false;
    }
    if (e.closest('[inert]')) return false;
    if (topModal && !topModal.contains(e)) return false;
    return true;
  };
  const bars = [...document.querySelectorAll('body > *, body > * > *')].filter(e => {
    const c = css(e);
    if (c.position !== 'sticky' && c.position !== 'fixed') return false;
    const r = e.getBoundingClientRect();
    return r.top <= 1 && r.width >= vw * 0.9 && r.height > 0 && r.height < vh * 0.3 && c.display !== 'none' && c.visibility !== 'hidden';
  });
  const barBottom = bars.reduce((m, e) => Math.max(m, e.getBoundingClientRect().bottom), 0);
  const inLayer = (e: Element) => {
    for (let a: Element | null = e; a && a !== document.body; a = a.parentElement) {
      const p = css(a).position;
      if (p === 'fixed' || p === 'sticky') return true;
    }
    return false;
  };
  const visibleRect = (e: Element): Box | null => {
    const r = e.getBoundingClientRect();
    let x0 = r.left;
    let y0 = r.top;
    let x1 = r.right;
    let y1 = r.bottom;
    if (!inLayer(e)) y0 = Math.max(y0, barBottom);
    for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const c = css(a);
      if (c.overflowX !== 'visible' || c.overflowY !== 'visible') {
        const ar = a.getBoundingClientRect();
        if (c.overflowX !== 'visible') {
          x0 = Math.max(x0, ar.left);
          x1 = Math.min(x1, ar.right);
        }
        if (c.overflowY !== 'visible') {
          y0 = Math.max(y0, ar.top);
          y1 = Math.min(y1, ar.bottom);
        }
      }
      if (c.position === 'fixed' || a.tagName === 'DIALOG') break;
    }
    x0 = Math.max(x0, 0);
    y0 = Math.max(y0, 0);
    x1 = Math.min(x1, vw);
    y1 = Math.min(y1, vh);
    return x1 - x0 >= 1 && y1 - y0 >= 1 ? { left: x0, top: y0, right: x1, bottom: y1 } : null;
  };
  const inSidewaysScroller = (e: Element) => {
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      const c = css(a);
      if (!/(auto|scroll|hidden|clip)/.test(c.overflowX)) continue;
      const ar = a.getBoundingClientRect();
      if (ar.width < vw - 1) return true;
    }
    return false;
  };
  const matches = (e: Element | null, sel?: string) => !!e && !!sel && (e.matches(sel) || !!e.closest(sel));
  const allowedBy = (kind: string, a: Element | null, b: Element | null): string | null => {
    for (const r of allow) {
      if (r.kind !== kind && r.kind !== '*') continue;
      const okA = !r.a || matches(a, r.a);
      const okB = !r.b || matches(b, r.b);
      const okSwap = !r.a || !r.b ? false : matches(b, r.a) && matches(a, r.b);
      if ((okA && okB) || okSwap) return r.why;
    }
    return null;
  };
  const add = (kind: string, a: Element | null, b: Element | null, detail: string) => {
    out.push({ kind, a: describe(a), b: describe(b), detail, allowed: allowedBy(kind, a, b) });
  };

  const sw = document.documentElement.scrollWidth;
  if (sw > vw + 1) add('page-overflow', document.documentElement, null, `scrollWidth ${sw} > viewport ${vw}`);

  const all: Element[] = [];
  for (const root of roots) all.push(root, ...root.querySelectorAll('*'));
  const seen = new Set<Element>();
  const seenAll = all.filter(e => {
    if (seen.has(e)) return false;
    seen.add(e);
    return !['SCRIPT', 'STYLE', 'BR', 'SOURCE', 'TEMPLATE'].includes(e.tagName) && !(e instanceof SVGElement);
  });
  const els = seenAll.filter(shown);
  const elSet = new Set(els);

  for (const e of els) {
    const c = css(e);
    if (!/(auto|scroll|hidden|clip)/.test(c.overflowX)) continue;
    const r = e.getBoundingClientRect();
    if (r.width < vw - 1) continue;
    if (e.scrollWidth > e.clientWidth + 1) add('page-overflow', e, null, `full-width box scrolls sideways: scrollWidth ${e.scrollWidth} > ${e.clientWidth}`);
  }

  for (const e of els) {
    if (decorative(e)) continue;
    const r = e.getBoundingClientRect();
    if ((r.right > vw + 1 || r.left < -1) && !inSidewaysScroller(e)) {
      const p = e.parentElement;
      if (p && elSet.has(p)) {
        const pr = p.getBoundingClientRect();
        if (pr.right > vw + 1 || pr.left < -1) continue;
      }
      add('off-screen', e, null, `x ${Math.round(r.left)}..${Math.round(r.right)} of ${vw}`);
    }
  }

  for (const e of seenAll) {
    const r = e.getBoundingClientRect();
    if (r.width >= 2 && r.height >= 2) continue;
    if (e.scrollWidth < 24 || e.scrollHeight < 10) continue;
    if (css(e).overflowX === 'visible' && css(e).overflowY === 'visible') continue;
    let hiddenUp = false;
    for (let a: Element | null = e; a && a !== document.documentElement; a = a.parentElement) {
      const c = css(a);
      if (c.display === 'none' || c.visibility === 'hidden' || (a as HTMLElement).hidden) {
        hiddenUp = true;
        break;
      }
    }
    if (e.closest('dialog:not([open])') || e.classList.contains('ui-visually-hidden')) hiddenUp = true;
    if (!hiddenUp && !e.closest('[inert]')) add('collapsed', e, null, `box ${Math.round(r.width)}x${Math.round(r.height)}, content ${e.scrollWidth}x${e.scrollHeight}`);
  }

  for (const e of els) {
    const own = [...e.childNodes].some(n => n.nodeType === 3 && (n.textContent ?? '').trim());
    if (!own) continue;
    const c = css(e);
    if (c.display === 'inline' || c.display === 'contents') continue;
    if (['INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(e.tagName)) continue;
    const overX = e.scrollWidth - e.clientWidth;
    const overY = e.scrollHeight - e.clientHeight;
    if (overX <= 1 && overY <= 2) continue;
    if (/(auto|scroll)/.test(c.overflowX + c.overflowY)) continue;
    const clamp = c.getPropertyValue('-webkit-line-clamp');
    const truncates = c.textOverflow === 'ellipsis' || (!!clamp && clamp !== 'none');
    if (c.overflowX === 'visible' && c.overflowY === 'visible') {
      const rg = document.createRange();
      rg.selectNodeContents(e);
      const tr = rg.getBoundingClientRect();
      const er = e.getBoundingClientRect();
      const fs = parseFloat(c.fontSize) || 16;
      const lh = parseFloat(c.lineHeight) || fs * 1.2;
      const slackY = 2 + Math.max(0, (fs * 1.15 - lh) / 2);
      const spill = Math.max(tr.right - er.right, er.left - tr.left, tr.bottom - er.bottom - slackY, er.top - tr.top - slackY);
      if (spill > 1) add('text-overflow', e, null, `text ${Math.round(tr.left)},${Math.round(tr.top)}..${Math.round(tr.right)},${Math.round(tr.bottom)} outside ${Math.round(er.left)},${Math.round(er.top)}..${Math.round(er.right)},${Math.round(er.bottom)}`);
    } else if (!truncates && (overX > 1 || overY > 2)) {
      add('text-clipped', e, null, `scroll ${e.scrollWidth}x${e.scrollHeight} > client ${e.clientWidth}x${e.clientHeight}`);
    }
  }

  const inter = els.filter(e => e.matches(INTERACTIVE) && !(e as HTMLButtonElement).disabled && css(e).pointerEvents !== 'none');
  const vis = new Map<Element, Box | null>(inter.map(e => [e, visibleRect(e)]));
  const live = inter.filter(e => vis.get(e));
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!;
      const b = live[j]!;
      if (a.contains(b) || b.contains(a)) continue;
      const ra = vis.get(a)!;
      const rb = vis.get(b)!;
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const hh = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 2 && hh > 2) add('overlap', a, b, `${Math.round(w)}x${Math.round(hh)} px shared`);
    }
  }

  const inkRects: (Box & { node: Node; el: Element })[] = [];
  for (const root of roots) {
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (!(n.textContent ?? '').trim()) continue;
      const pe = n.parentElement;
      if (!pe || !shown(pe) || decorative(pe) || ['SCRIPT', 'STYLE', 'TEMPLATE', 'OPTION'].includes(pe.tagName)) continue;
      const clip = visibleRect(pe);
      if (!clip) continue;
      const rg = document.createRange();
      rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) {
        const x0 = Math.max(r.left, clip.left);
        const x1 = Math.min(r.right, clip.right);
        const y0 = Math.max(r.top, clip.top);
        const y1 = Math.min(r.bottom, clip.bottom);
        if (x1 - x0 >= 1 && y1 - y0 >= 1) inkRects.push({ node: n, el: pe, left: x0, top: y0, right: x1, bottom: y1 });
      }
    }
  }
  const coverSeen = new Set<string>();
  for (const e of live) {
    const r = vis.get(e)!;
    for (const t of inkRects) {
      if (e.contains(t.node)) continue;
      if (t.el.closest('label')?.contains(e) || (e as HTMLInputElement).labels?.length && [...((e as HTMLInputElement).labels ?? [])].some(l => l.contains(t.node))) continue;
      const w = Math.min(r.right, t.right) - Math.max(r.left, t.left);
      const hh = Math.min(r.bottom, t.bottom) - Math.max(r.top, t.top);
      if (w <= 2 || hh <= 2) continue;
      const key = `${describe(e)}|${describe(t.el)}`;
      if (coverSeen.has(key)) continue;
      coverSeen.add(key);
      add('covers-text', e, t.el, `${Math.round(w)}x${Math.round(hh)} px of "${(t.node.textContent ?? '').trim().slice(0, 24)}" under it`);
    }
  }

  for (const e of live) {
    const r = vis.get(e)!;
    const x = (r.left + r.right) / 2;
    const y = (r.top + r.bottom) / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || hit === e || e.contains(hit)) continue;
    const lab = hit.closest('label');
    if (lab && lab.contains(e)) continue;
    const labels = (e as HTMLInputElement).labels;
    if (labels && [...labels].some(l => l.contains(hit))) continue;
    if (hit.contains(e)) {
      add('occluded', e, hit, `click at ${Math.round(x)},${Math.round(y)} reaches its ancestor`);
      continue;
    }
    add('occluded', e, hit, `click at ${Math.round(x)},${Math.round(y)} reaches ${describe(hit)}`);
  }

  const big = (e: Element) => {
    const r = e.getBoundingClientRect();
    return r.width * r.height > vw * vh * 0.5;
  };
  const fixed = els
    .filter(e => {
      const p = css(e).position;
      return (p === 'fixed' || p === 'sticky') && !big(e) && !decorative(e);
    })
    .filter(e => !els.some(o => o !== e && o.contains(e) && ['fixed', 'sticky'].includes(css(o).position)));
  for (let i = 0; i < fixed.length; i++) {
    for (let j = i + 1; j < fixed.length; j++) {
      const a = fixed[i]!;
      const b = fixed[j]!;
      if (a.contains(b) || b.contains(a)) continue;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const w = Math.min(ra.right, rb.right, vw) - Math.max(ra.left, rb.left, 0);
      const hh = Math.min(ra.bottom, rb.bottom, vh) - Math.max(ra.top, rb.top, 0);
      if (w > 2 && hh > 2) add('fixed-overlap', a, b, `${Math.round(w)}x${Math.round(hh)} px shared`);
    }
  }
  return out;
}

export async function runAudit(page: Page, opts: AuditOptions = {}): Promise<AuditFinding[]> {
  return page.evaluate(overlapAudit, opts);
}

export async function expectNoOverlaps(page: Page, label: string, allow: AllowRule[] = [], scope?: string): Promise<AuditFinding[]> {
  const findings = await runAudit(page, scope ? { allow, scope } : { allow });
  await test.info().attach(`audit-${label}.json`, { body: JSON.stringify(findings, null, 2), contentType: 'application/json' });
  const bad = findings.filter(f => !f.allowed);
  const text = bad.map(f => `  ${f.kind}: ${f.a ?? ''}${f.b ? ` <> ${f.b}` : ''} (${f.detail})`).join('\n');
  expect(bad, `overlap audit "${label}" found ${bad.length} problem(s):\n${text}`).toEqual([]);
  return findings;
}
