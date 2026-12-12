import { h } from '../core/h.ts';
import type { Screen, UiContext } from '../context.ts';

export function gameScreen(ctx: UiContext): Screen {
  const el = h('div', { class: 'ui-screen', testid: 'screen-game' }, h('button', { type: 'button', class: 'ui-btn ui-interactive', testid: 'game-leave', onclick: () => { ctx.game.stop(); ctx.go('landing'); } }, 'Leave'));
  return { el };
}
