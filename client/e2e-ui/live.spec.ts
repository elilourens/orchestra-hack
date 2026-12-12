import { expect, type Page, test } from '@playwright/test';
import { auditAtWidths, expectScreen, settle } from './helpers.ts';

const STDB_URL = process.env.STDB_URL ?? '';
const STDB_DB = process.env.STDB_DB ?? '';

test.describe.configure({ mode: 'serial' });
test.skip(!STDB_URL || !STDB_DB, 'needs a local SpacetimeDB (scripts/e2e-ui.mjs starts one when the spacetime CLI is installed)');

async function playAndWait(page: Page): Promise<void> {
  await page.getByTestId('play').click();
  await expect(page.getByTestId('loading')).toBeVisible();
  await expect(page.getByTestId('screen-game')).toBeVisible({ timeout: 90_000 });
  await expectScreen(page, 'game');
}

async function openPlay(page: Page, name: string): Promise<void> {
  const q = new URLSearchParams({ stdb: STDB_URL, db: STDB_DB, fresh: '1', name });
  await page.goto(`/play.html?${q.toString()}`);
  await page.waitForFunction(() => !!window.__pw?.ui);
  await expectScreen(page, 'landing');
  await expect(page.getByTestId('conn-state')).toHaveText('Connected', { timeout: 20_000 });
}

function myWeaponId(page: Page): Promise<string> {
  return page.evaluate(() => {
    const net = (window.__pw?.integrated as { net: { me?: { weaponId: bigint } } } | undefined)?.net;
    return String(net?.me?.weaponId ?? '');
  });
}

test.describe('live game through play.html', () => {
  test('connects, plays the horror map, shows the real HUD and scoreboard, pauses and leaves', async ({ page }) => {
    await openPlay(page, 'LiveCorgi');
    await expect.poll(async () => Number(await page.getByTestId('online-count').textContent())).toBeGreaterThanOrEqual(1);
    await playAndWait(page);
    await expect(page.getByTestId('hud-hp')).toContainText('100', { timeout: 30_000 });
    await expect(page.getByTestId('hud-ammo')).toContainText(/\d/);
    await page.keyboard.down('Tab');
    await expect(page.getByTestId('scoreboard')).toContainText('LiveCorgi');
    await page.keyboard.up('Tab');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause')).toBeVisible();
    await page.getByTestId('pause-leave').click();
    await page.getByTestId('confirm-leave-confirm').click();
    await expectScreen(page, 'landing');
  });

  test('forges with the mock forge, registers on the server and equips it', async ({ page }) => {
    await openPlay(page, 'ForgeCorgi');
    await page.getByTestId('nav-forge').click();
    await expectScreen(page, 'forge');
    await page.getByTestId('forge-prompt').fill('grave digger shovel shotgun');
    await page.getByTestId('forge-submit').click();
    await expect(page.getByTestId('forge-keep')).toBeVisible({ timeout: 20_000 });
    const before = await myWeaponId(page);
    await page.getByTestId('forge-keep').click();
    await expect(page.getByTestId('forge-kept')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('forge-equip').click();
    await expect.poll(() => myWeaponId(page), { timeout: 10_000 }).not.toBe(before);
    await page.getByTestId('forge-goto-loadout').click();
    await expectScreen(page, 'loadout');
    await expect(page.getByTestId('loadout-slot-primary')).toContainText(/Shovel|Grave|Digger/i);
  });

  test('lobby lists the server matches and joins one', async ({ page }) => {
    await openPlay(page, 'LobbyCorgi');
    await page.getByTestId('nav-lobby').click();
    await expectScreen(page, 'lobby');
    const join = page.locator('[data-testid^="lobby-join-"]:not([disabled])').first();
    await expect(join).toBeVisible({ timeout: 10_000 });
    await join.click();
    await expectScreen(page, 'room');
    await expect(page.getByTestId('room-members')).toContainText('LobbyCorgi', { timeout: 10_000 });
    await page.getByTestId('room-leave').click();
    await expectScreen(page, 'lobby');
  });

  test('overlap audit of the live HUD over the real game at four widths', async ({ page }) => {
    await openPlay(page, 'AuditCorgi');
    await playAndWait(page);
    await expect(page.getByTestId('hud-hp')).toContainText('100', { timeout: 30_000 });
    await auditAtWidths(page, 'live-hud', async p => {
      await settle(p);
      await expect(p.getByTestId('hud')).toBeVisible();
    });
  });
});
