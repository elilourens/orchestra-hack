import { h } from '../core/h.ts';
import type { Screen, UiContext } from '../context.ts';
import { screenShell } from './shell.ts';

export function characterScreen(ctx: UiContext): Screen {
  return { el: screenShell(ctx, { title: 'Character forge', testid: 'character', body: h('p', null, 'Character') }) };
}
