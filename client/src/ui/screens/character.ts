import type { Screen, UiContext } from '../context.ts';
import { forgeScreen } from './forge.ts';

export { CHARACTER_SUGGESTIONS } from './forge.ts';

export function characterScreen(ctx: UiContext): Screen {
  return forgeScreen(ctx, 'character');
}
