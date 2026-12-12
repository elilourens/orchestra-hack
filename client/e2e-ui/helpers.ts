import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { type AllowRule, expectNoOverlaps } from './audit.ts';

export const SHOTS_DIR = process.env.UI_SHOTS_DIR ?? join(homedir(), 'orchestra-hack-e2e', 'ui');

export const WIDTHS: readonly { width: number; height: number }[] = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
];

export async function gotoUi(page: Page, query: Record<string, string> | string = ''): Promise<void> {
  const qs = typeof query === 'string' ? query : new URLSearchParams(query).toString();
  await page.goto(`/ui.html${qs ? `?${qs.replace(/^\?/, '')}` : ''}`);
  await page.waitForFunction(() => !!window.__pw?.ui);
  await page.evaluate(() => document.fonts.ready);
}

export async function screenId(page: Page): Promise<string> {
  return page.evaluate(() => window.__pw?.ui?.screen() ?? '');
}

export async function expectScreen(page: Page, id: string): Promise<void> {
  await expect(page.getByTestId(`screen-${id}`)).toBeVisible();
  await expect.poll(() => screenId(page)).toBe(id);
}

export async function shot(page: Page, name: string): Promise<string> {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const width = page.viewportSize()?.width ?? 0;
  const path = join(SHOTS_DIR, `${name}-${width}.png`);
  await page.screenshot({ path });
  return path;
}

export async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await page.waitForTimeout(80);
}

export interface AuditStep {
  allow?: AllowRule[];
  scope?: string;
}

export async function auditAtWidths(page: Page, name: string, prepare: (page: Page) => Promise<void>, step: AuditStep = {}): Promise<void> {
  for (const vp of WIDTHS) {
    await page.setViewportSize(vp);
    await prepare(page);
    await settle(page);
    await expectNoOverlaps(page, `${name}-${vp.width}`, step.allow ?? [], step.scope);
    await shot(page, name);
  }
}
