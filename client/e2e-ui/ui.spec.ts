import { expect, type Page, test } from '@playwright/test';
import { auditAtWidths, expectScreen, gotoUi, settle } from './helpers.ts';

async function landing(page: Page): Promise<void> {
  await gotoUi(page);
  await expectScreen(page, 'landing');
  await expect(page.getByTestId('conn-state')).toHaveText('Connected');
}

test.describe('landing', () => {
  test('map and mode picks persist across a reload', async ({ page }) => {
    await landing(page);
    await expect(page.getByTestId('map-picker-corgi-horror')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('mode-picker-zombies')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('map-picker-corgi-cafe').click();
    await page.getByTestId('mode-picker-pvp').click();
    await expect(page.getByTestId('play-summary')).toHaveText('Corgi Cafe · PvP');
    await page.reload();
    await page.waitForFunction(() => !!window.__pw?.ui);
    await expect(page.getByTestId('map-picker-corgi-cafe')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('mode-picker-pvp')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('mode-picker-pvp').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('mode-picker-zombies')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('mode-picker-zombies')).toBeFocused();
  });

  test('name entry reaches the bridge', async ({ page }) => {
    await landing(page);
    const input = page.getByTestId('callsign');
    await input.fill('Night Corgi');
    await input.press('Enter');
    await input.blur();
    await expect.poll(() => page.evaluate(() => (window.__pw?.mock as { bridge: { myName: { get(): string } } }).bridge.myName.get())).toBe('Night Corgi');
  });

  test('every nav button reaches its screen', async ({ page }) => {
    await landing(page);
    const targets: [string, string][] = [
      ['nav-lobby', 'lobby'],
      ['nav-forge', 'forge'],
      ['nav-character', 'character'],
      ['nav-loadout', 'loadout'],
      ['nav-range', 'game'],
    ];
    for (const [nav, screen] of targets) {
      await page.evaluate(() => window.__pw?.ui?.go('landing'));
      await expectScreen(page, 'landing');
      await page.getByTestId(nav).click();
      await expectScreen(page, screen);
    }
    await page.evaluate(() => window.__pw?.ui?.go('landing'));
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('settings')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings')).toBeHidden();
  });

  test('play starts a match', async ({ page }) => {
    await landing(page);
    await page.getByTestId('play').click();
    await expectScreen(page, 'game');
  });

  test('play shows a loading state with progress', async ({ page }) => {
    await gotoUi(page, { load: '1500' });
    await expectScreen(page, 'landing');
    await page.getByTestId('play').click();
    await expect(page.getByTestId('loading')).toBeVisible();
    await expect(page.getByTestId('loading').getByRole('progressbar')).toHaveAttribute('aria-valuenow', /\d+/);
    await expectScreen(page, 'game');
    await expect(page.getByTestId('loading')).toBeHidden();
  });

  test('loading state overlap audit at four widths', async ({ page }) => {
    await gotoUi(page, { load: '600000' });
    await expectScreen(page, 'landing');
    await page.getByTestId('play').click();
    await auditAtWidths(page, 'loading', async p => {
      await expect(p.getByTestId('loading')).toBeVisible();
    });
  });

  test('overlap audit at four widths', async ({ page }) => {
    await gotoUi(page);
    await auditAtWidths(page, 'landing', async p => {
      await expectScreen(p, 'landing');
      await expect(p.getByTestId('conn-state')).toHaveText('Connected');
    });
  });
});

test.describe('error and disconnect', () => {
  test('connect failure shows an alert with Retry that recovers', async ({ page }) => {
    await gotoUi(page, { fail: '1' });
    await expectScreen(page, 'error');
    const alert = page.getByTestId('screen-error').getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(page.getByTestId('error-retry')).toBeVisible();
    await page.evaluate(() => (window.__pw?.mock as { bridge: { setFailConnect(v: boolean): void } }).bridge.setFailConnect(false));
    await page.getByTestId('error-retry').click();
    await expectScreen(page, 'landing');
  });

  test('error screen overlap audit at four widths', async ({ page }) => {
    await gotoUi(page, { fail: '1' });
    await auditAtWidths(page, 'error', async p => {
      await expectScreen(p, 'error');
      await expect(p.getByTestId('error-retry')).toBeVisible();
    });
  });

  test('a dropped connection shows a banner with Retry', async ({ page }) => {
    await landing(page);
    await page.evaluate(() => (window.__pw?.mock as { bridge: { disconnect(r: string): void } }).bridge.disconnect('test'));
    const banner = page.getByTestId('conn-banner');
    await expect(banner).toBeVisible();
    await expect(banner.getByRole('alert')).toContainText('Disconnected');
    await page.getByTestId('conn-retry').click();
    await expect(banner).toBeHidden();
    await expect(page.getByTestId('conn-state')).toHaveText('Connected');
  });

  test('disconnect banner overlap audit at four widths', async ({ page }) => {
    await landing(page);
    await page.evaluate(() => (window.__pw?.mock as { bridge: { disconnect(r: string): void } }).bridge.disconnect('test'));
    await auditAtWidths(
      page,
      'disconnect-banner',
      async p => {
        await expect(p.getByTestId('conn-banner')).toBeVisible();
      },
    );
  });
});

test.describe('settings dialog', () => {
  test('opens as a modal and passes the overlap audit at four widths', async ({ page }) => {
    await landing(page);
    await auditAtWidths(page, 'settings', async p => {
      const open = await p.getByTestId('settings').isVisible();
      if (!open) await p.evaluate(() => window.__pw?.ui?.openSettings());
      await expect(p.getByTestId('settings')).toBeVisible();
      await settle(p);
    });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings')).toBeHidden();
  });
});
