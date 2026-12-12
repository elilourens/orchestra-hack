import { h } from '../core/h.ts';
import type { UiContext } from '../context.ts';
import { createDialog, type DialogHandle } from '../components/dialog.ts';

export function createSettingsDialog(ctx: UiContext): DialogHandle {
  return createDialog({ title: 'Settings', testid: 'settings', host: ctx.root, body: h('p', null, 'Settings') });
}
