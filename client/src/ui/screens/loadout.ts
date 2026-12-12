import { h } from '../core/h.ts';
import type { Screen, UiContext } from '../context.ts';
import { screenShell } from './shell.ts';

export function loadoutScreen(ctx: UiContext): Screen {
  return { el: screenShell(ctx, { title: 'Loadout', testid: 'loadout', body: h('p', null, 'Loadout') }) };
}
