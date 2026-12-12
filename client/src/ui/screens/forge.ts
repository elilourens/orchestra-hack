import { h } from '../core/h.ts';
import type { Screen, UiContext } from '../context.ts';
import { screenShell } from './shell.ts';

export function forgeScreen(ctx: UiContext): Screen {
  return { el: screenShell(ctx, { title: 'Weapon forge', testid: 'forge', body: h('p', null, 'Forge') }) };
}
