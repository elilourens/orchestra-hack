import type { ScreenId, UiContext } from './context.ts';
import { hudPerf } from './screens/hudPerf.ts';

export interface UiTestHook {
  screen(): ScreenId;
  go(id: ScreenId): void;
  openSettings(): void;
  ctx: UiContext;
  hudPerf: typeof hudPerf;
}

declare global {
  interface Window {
    __pw?: Record<string, unknown> & { ui?: UiTestHook };
  }
}

export function installTestHook(ctx: UiContext): void {
  const hook: UiTestHook = {
    screen: () => ctx.current(),
    go: id => ctx.go(id),
    openSettings: () => ctx.openSettings(null),
    ctx,
    hudPerf,
  };
  window.__pw = window.__pw ?? {};
  window.__pw.ui = hook;
}
