import { type Child, h } from '../core/h.ts';
import type { UiContext } from '../context.ts';
import { icon, iconButton } from '../components/kit.ts';

export function topBar(ctx: UiContext, o: { title: string; testid: string; back?: boolean; actions?: Child }): HTMLElement {
  const online = h('span', { class: 'ui-chip', testid: `${o.testid}-online` }, h('span', { class: 'ui-dot', style: 'color: var(--success)' }), h('span', { class: 'ui-num' }, '0'), 'online');
  const count = online.querySelector('.ui-num')!;
  ctx.bridge.onlineCount.subscribe(n => {
    count.textContent = String(n);
  });
  return h(
    'header',
    { class: 'ui-topbar' },
    o.back !== false ? iconButton('back', 'Back', `${o.testid}-back`, () => ctx.back(), 'secondary') : null,
    h('h1', { class: 'ui-topbar-title ui-display', tabindex: '-1' }, o.title),
    h('div', { class: 'ui-topbar-actions' }, o.actions ?? null, online, iconButton('gear', 'Settings', `${o.testid}-settings`, e => ctx.openSettings(e.currentTarget as Element), 'secondary')),
  );
}

export function screenShell(ctx: UiContext, o: { title: string; testid: string; back?: boolean; actions?: Child; body: Child; wide?: boolean }): HTMLElement {
  return h(
    'div',
    { class: 'ui-screen', testid: `screen-${o.testid}` },
    topBar(ctx, o),
    h('div', { class: 'ui-screen-body', 'data-wide': o.wide ? '' : undefined }, o.body),
  );
}

export { icon };
