import { h } from '../core/h.ts';
import type { Screen, UiContext } from '../context.ts';
import { screenShell } from './shell.ts';

export function lobbyScreen(ctx: UiContext): Screen {
  return { el: screenShell(ctx, { title: 'Lobby', testid: 'lobby', body: h('p', null, 'Lobby') }) };
}

export function roomScreen(ctx: UiContext): Screen {
  return { el: screenShell(ctx, { title: 'Match', testid: 'room', body: h('p', null, 'Room') }) };
}
