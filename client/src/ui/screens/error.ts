import { h } from '../core/h.ts';
import type { Screen, UiContext } from '../context.ts';
import { alertBox, button } from '../components/kit.ts';

export function errorScreen(ctx: UiContext): Screen {
  const slot = h('div', { class: 'ui-stack', 'data-gap': '3' });
  const render = () => {
    const c = ctx.bridge.connection.get();
    const reason = c.kind === 'error' || c.kind === 'offline' ? c.reason : 'Something went wrong.';
    slot.replaceChildren(
      alertBox(reason, {
        label: 'Retry',
        testid: 'error-retry',
        onClick: async () => {
          try {
            await ctx.bridge.connect();
            ctx.go('landing');
          } catch {
            render();
          }
        },
      }),
      h('div', { class: 'ui-row' }, button({ label: 'Settings', icon: 'gear', testid: 'error-settings', onClick: e => ctx.openSettings(e.currentTarget as Element) }), button({ label: 'Weapon forge', icon: 'anvil', testid: 'error-forge', onClick: () => ctx.go('forge') })),
    );
  };
  const el = h(
    'div',
    { class: 'ui-screen', testid: 'screen-error' },
    h(
      'div',
      { class: 'ui-error-wrap' },
      h('h1', { class: 'ui-display ui-error-title', tabindex: '-1' }, 'Lost in the dark'),
      h('p', { class: 'ui-dim' }, 'The game server is not answering. Your loadout and settings are safe on this device.'),
      slot,
    ),
  );
  return { el, enter: render };
}
