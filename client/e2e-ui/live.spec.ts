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

async function quickPlay(page: Page): Promise<void> {
  const game = page.getByTestId('screen-game');
  const loading = page.getByTestId('loading');
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.getByTestId('play').click();
    const started = await expect
      .poll(async () => (await game.isVisible()) || (await loading.isVisible()), { timeout: 8_000 })
      .toBe(true)
      .then(() => true)
      .catch(() => false);
    if (started) break;
  }
  await expect(game).toBeVisible({ timeout: 90_000 });
  await expectScreen(page, 'game');
}

function liveState(page: Page): Promise<{ id: string; matchId: number; frame: number; seq: number }> {
  return page.evaluate(() => {
    const slot = window.__pw?.integrated as { net: { me?: { id: string; matchId: number } }; loadedHost: { game: { renderer: { info: { render: { frame: number } } }; seq?: number } } | null } | undefined;
    return { id: slot?.net.me?.id ?? '', matchId: slot?.net.me?.matchId ?? 0, frame: slot?.loadedHost?.game.renderer.info.render.frame ?? 0, seq: Number(slot?.loadedHost?.game.seq ?? 0) };
  });
}

function weaponOf(page: Page, playerId: string): Promise<string> {
  return page.evaluate(id => {
    const net = (window.__pw?.integrated as { net: { players: Map<string, { weaponId: bigint }> } } | undefined)?.net;
    return String(net?.players.get(id)?.weaponId ?? '');
  }, playerId);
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
    await expect(page.getByTestId('forge-equip')).toBeVisible({ timeout: 20_000 });
    const before = await myWeaponId(page);
    await page.getByTestId('forge-equip').click();
    await expect(page.getByTestId('forge-done')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => myWeaponId(page), { timeout: 10_000 }).not.toBe(before);
    await page.getByTestId('forge-goto-loadout').click();
    await expectScreen(page, 'loadout');
    await expect(page.getByTestId('loadout-slot-primary')).toContainText(/Shovel|Grave|Digger/i);
  });

  test('pause-menu forge mid-match: the match keeps ticking and the other client sees the new weapon', async ({ page, browser }) => {
    test.setTimeout(240_000);
    const otherCtx = await browser.newContext();
    const other = await otherCtx.newPage();
    try {
      await openPlay(page, 'PauseForger');
      await openPlay(other, 'Watcher');
      await quickPlay(page);
      await expect(page.getByTestId('hud-hp')).toContainText('100', { timeout: 30_000 });
      await quickPlay(other);
      const a = await liveState(page);
      await expect.poll(async () => (await liveState(other)).matchId, { timeout: 20_000 }).toBe(a.matchId);
      await expect.poll(() => weaponOf(other, a.id), { timeout: 20_000 }).not.toBe('');
      const before = await myWeaponId(page);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('pause')).toBeVisible();
      const pausedAt = await liveState(page);
      await page.getByTestId('pause-forge-prompt').fill('grave digger shovel shotgun');
      await page.getByTestId('pause-forge-submit').click();
      await expect.poll(async () => (await liveState(page)).frame, { timeout: 30_000 }).toBeGreaterThan(pausedAt.frame + 30);
      await expect.poll(async () => (await liveState(page)).seq, { timeout: 30_000 }).toBeGreaterThan(pausedAt.seq);
      await expect(page.getByTestId('pause-forge-equip')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('pause-forge-name')).not.toBeEmpty();
      await page.getByTestId('pause-forge-equip').click();
      await expect(page.getByTestId('pause-forge-done')).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => myWeaponId(page), { timeout: 15_000 }).not.toBe(before);
      const after = await myWeaponId(page);
      await expect.poll(() => weaponOf(other, a.id), { timeout: 15_000 }).toBe(after);
      await page.getByTestId('pause-forge-done-resume').click();
      await expect(page.getByTestId('pause')).toBeHidden();
      await expectScreen(page, 'game');
    } finally {
      await otherCtx.close();
    }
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

  test('first join from the lobby into a non-default mode shows no error', async ({ page, browser }) => {
    const otherCtx = await browser.newContext();
    const other = await otherCtx.newPage();
    try {
      await openPlay(page, 'PvpHost');
      await page.getByTestId('nav-lobby').click();
      await expectScreen(page, 'lobby');
      await page.getByTestId('lobby-create').click();
      await expect(page.getByTestId('create-dialog')).toBeVisible();
      await page.getByTestId('create-mode-pvp').click();
      await page.getByTestId('create-submit').click();
      await expectScreen(page, 'room');
      const host = await liveState(page);
      expect(host.matchId).toBeGreaterThan(0);
      await openPlay(other, 'PvpGuest');
      const errors: string[] = [];
      other.on('pageerror', e => errors.push(String(e)));
      await other.getByTestId('nav-lobby').click();
      await expectScreen(other, 'lobby');
      await other.getByTestId('lobby-filter-mode-pvp').click();
      const join = other.getByTestId(`lobby-join-${host.matchId}`);
      await expect(join).toBeVisible({ timeout: 15_000 });
      await join.click();
      await expectScreen(other, 'room');
      await expect(other.getByTestId('room-members')).toContainText('PvpGuest', { timeout: 10_000 });
      await expect(other.getByTestId('room-members')).toContainText('PvpHost');
      await expect.poll(async () => (await liveState(other)).matchId, { timeout: 10_000 }).toBe(host.matchId);
      await expect(other.locator('[data-testid="toast"][data-tone="error"]')).toHaveCount(0);
      await expect(other.getByTestId('room-empty')).toHaveCount(0);
      expect(errors).toEqual([]);
      await other.getByTestId('room-leave').click();
      await page.getByTestId('room-leave').click();
    } finally {
      await otherCtx.close();
    }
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
