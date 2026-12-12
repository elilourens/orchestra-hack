import { expect, type Page, test } from '@playwright/test';
import { auditAtWidths, expectScreen, gotoUi, mockCall, settle, startMockMatch } from './helpers.ts';

async function open(page: Page, screen: string, extra: Record<string, string> = {}): Promise<void> {
  await gotoUi(page, { screen, ...extra });
  await expectScreen(page, screen);
}

async function forgeOnce(page: Page, prompt: string): Promise<void> {
  await page.getByTestId('forge-prompt').fill(prompt);
  await page.getByTestId('forge-submit').click();
  await expect(page.getByTestId('forge-equip')).toBeVisible({ timeout: 20_000 });
}

test.describe('weapon forge', () => {
  test('one prompt with suggestions, one Forge button, the generator behind More options', async ({ page }) => {
    await open(page, 'forge');
    await expect(page.getByTestId('forge-kind-weapon')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('forge-submit')).toBeDisabled();
    await expect(page.getByTestId('forge-suggestion-1')).toBeVisible();
    await expect(page.getByTestId('forge-generator')).toBeHidden();
    await expect(async () => {
      if ((await page.getByTestId('forge-advanced').getAttribute('open')) === null) await page.getByTestId('forge-advanced-toggle').click();
      await expect(page.getByTestId('forge-generator')).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await page.getByTestId('forge-suggestion-1').click();
    await expect(page.getByTestId('forge-prompt')).not.toHaveValue('');
    await expect(page.getByTestId('forge-submit')).toBeEnabled();
    await page.getByTestId('forge-kind-character').click();
    await expectScreen(page, 'character');
    await expect(page.getByTestId('forge-kind-character')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('char-prompt')).not.toHaveValue('');
    await page.getByTestId('forge-kind-weapon').click();
    await expectScreen(page, 'forge');
  });

  test('forges through the mock forge service, previews, shows stats and equips the weapon', async ({ page }) => {
    await open(page, 'forge');
    await expect(page.getByTestId('forge-preview')).toBeVisible();
    await forgeOnce(page, 'rusty bone saw shotgun');
    await expect(page.getByTestId('forge-progress-done')).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId('forge-progress')).toHaveAttribute('aria-valuenow', '100');
    for (const key of ['ttk', 'dps', 'damage', 'rpm', 'range', 'recoil', 'ammo', 'reload']) await expect(page.getByTestId(`forge-stat-${key}`)).toBeVisible();
    await expect(page.getByTestId('forge-weapon-name')).not.toBeEmpty();
    await page.getByTestId('forge-equip').click();
    await expect(page.getByTestId('forge-done')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__pw!.ui!.ctx.bridge.loadout.get().primary)).toMatch(/^forged:/);
    await page.getByTestId('forge-goto-loadout').click();
    await expectScreen(page, 'loadout');
    await expect(page.locator('[data-testid^="loadout-item-forged:"]').first()).toBeVisible();
  });

  test('staged progress follows the stream: concept image, printing, hologram reveal, card', async ({ page }) => {
    await open(page, 'forge', { forge: '0', forgeStep: '700' });
    await page.getByTestId('forge-prompt').fill('rusty bone saw shotgun');
    await page.getByTestId('forge-submit').click();
    await expect(page.getByTestId('forge-progress')).toBeVisible();
    await expect(page.getByTestId('forge-progress-concept')).toHaveAttribute('data-state', 'active');
    await expect(page.getByTestId('forge-concept')).toBeVisible();
    await expect(page.getByTestId('forge-concept')).toHaveAttribute('src', /^data:image\/svg/);
    await expect(page.getByTestId('forge-holo')).toHaveAttribute('data-printing', '');
    await expect(page.getByTestId('forge-progress-in_progress')).toHaveAttribute('data-state', 'active', { timeout: 10_000 });
    await expect(page.getByTestId('forge-progress-concept')).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId('forge-status')).toContainText('Printing');
    const mid = Number(await page.getByTestId('forge-progress').getAttribute('aria-valuenow'));
    expect(mid).toBeGreaterThan(10);
    expect(mid).toBeLessThan(100);
    await expect(page.getByTestId('forge-equip')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('forge-progress')).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId('forge-concept')).toBeHidden();
    await expect(page.getByTestId('forge-holo')).not.toHaveAttribute('data-printing', '');
    await expect(page.getByTestId('forge-new')).toBeVisible();
  });

  test('shows prompt cache hits', async ({ page }) => {
    await open(page, 'forge');
    await page.getByTestId('forge-prompt').fill('haunted espresso machine gun');
    await expect(page.getByTestId('forge-cache-hit')).toContainText('Mochi');
  });

  test('cancel leaves a next step, an error leaves a Retry, Forge another resets', async ({ page }) => {
    await open(page, 'forge', { forge: '0' });
    await page.getByTestId('forge-prompt').fill('slow cleaver rifle');
    await page.getByTestId('forge-submit').click();
    await page.getByTestId('forge-cancel').click();
    await expect(page.getByTestId('forge-cancelled')).toBeVisible();
    await expect(page.getByTestId('forge-again')).toBeVisible();
    await expect(page.getByTestId('forge-progress')).toHaveAttribute('data-state', 'stopped');
    await page.getByTestId('forge-prompt').fill('fail');
    await page.getByTestId('forge-submit').click();
    await expect(page.getByTestId('forge-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('forge-progress')).toHaveAttribute('data-state', 'error');
    await expect(page.getByTestId('forge-retry')).toBeVisible();
    await page.getByTestId('forge-retry').click();
    await expect(page.getByTestId('forge-error')).toBeVisible();
    await page.getByTestId('forge-prompt').fill('bone pistol');
    await page.getByTestId('forge-submit').click();
    await expect(page.getByTestId('forge-equip')).toBeVisible();
    await page.getByTestId('forge-new').click();
    await expect(page.getByTestId('forge-equip')).toBeHidden();
    await expect(page.getByTestId('forge-progress')).toBeHidden();
    await expect(page.getByTestId('forge-prompt')).toBeFocused();
  });

  test('overlap audit: idle, printing and result at four widths', async ({ page }) => {
    await open(page, 'forge');
    await auditAtWidths(page, 'forge-idle', async p => {
      await expect(p.getByTestId('forge-submit')).toBeVisible();
    });
    await page.getByTestId('forge-advanced-toggle').click();
    await auditAtWidths(page, 'forge-options', async p => {
      await expect(p.getByTestId('forge-generator')).toBeVisible();
    });
    await forgeOnce(page, 'rusty bone saw shotgun');
    await auditAtWidths(page, 'forge-result', async p => {
      await expect(p.getByTestId('forge-stats')).toBeVisible();
      await p.getByTestId('screen-forge').evaluate(el => el.scrollTo(0, 0));
    });
  });

  test('overlap audit: printing with the concept image at four widths', async ({ page }) => {
    test.setTimeout(90_000);
    await open(page, 'forge', { forge: '0', forgeStep: '3000' });
    await page.getByTestId('forge-prompt').fill('rusty bone saw shotgun');
    await page.getByTestId('forge-submit').click();
    await expect(page.getByTestId('forge-concept')).toBeVisible({ timeout: 15_000 });
    await auditAtWidths(page, 'forge-printing', async p => {
      await expect(p.getByTestId('forge-cancel')).toBeVisible();
      await expect(p.getByTestId('forge-concept')).toBeVisible();
    });
  });
});

test.describe('character forge', () => {
  test('forges a character, toggles the hitbox and equips it', async ({ page }) => {
    await open(page, 'character');
    await expect(page.getByTestId('forge-kind-character')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('char-prompt').fill('hooded vampire corgi with a cape');
    await page.getByTestId('char-submit').click();
    await expect(page.getByTestId('char-equip')).toBeVisible();
    await expect(page.getByTestId('char-progress-done')).toHaveAttribute('data-state', 'done');
    const hb = page.getByTestId('char-hitbox');
    const before = await hb.getAttribute('aria-pressed');
    await hb.click();
    await expect(hb).not.toHaveAttribute('aria-pressed', before ?? '');
    await expect(page.getByTestId('char-hitbox-note')).toBeVisible();
    await page.getByTestId('char-equip').click();
    await expect(page.getByTestId('char-done')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__pw!.ui!.ctx.bridge.loadout.get().character)).toMatch(/^char:/);
  });

  test('overlap audit: idle and result at four widths', async ({ page }) => {
    await open(page, 'character');
    await auditAtWidths(page, 'character-idle', async p => {
      await expect(p.getByTestId('char-submit')).toBeVisible();
    });
    await page.getByTestId('char-prompt').fill('plague doctor corgi');
    await page.getByTestId('char-submit').click();
    await expect(page.getByTestId('char-equip')).toBeVisible();
    await auditAtWidths(page, 'character-result', async p => {
      await expect(p.getByTestId('char-equip')).toBeVisible();
      await p.getByTestId('screen-character').evaluate(el => el.scrollTo(0, 0));
    });
  });
});

test.describe('lobby and room', () => {
  test('filters, creates a match, readies up and starts', async ({ page }) => {
    await open(page, 'lobby');
    await expect(page.getByTestId('lobby-join-m1')).toBeVisible();
    await page.getByTestId('lobby-filter-mode-pvp').click();
    await expect(page.getByTestId('lobby-match-m2')).toBeVisible();
    await expect(page.getByTestId('lobby-match-m1')).toBeHidden();
    await page.getByTestId('lobby-filter-mode-all').click();
    await page.getByTestId('lobby-create').click();
    await expect(page.getByTestId('create-dialog')).toBeVisible();
    await page.getByTestId('create-name').fill('Midnight shift');
    await page.getByTestId('create-mode-mixed').click();
    await page.getByTestId('create-submit').click();
    await expectScreen(page, 'room');
    await expect(page.getByTestId('room-members')).toContainText('Stray');
    const ready = page.getByTestId('room-ready');
    await expect(ready).toHaveAttribute('aria-pressed', 'false');
    await ready.click();
    await expect(ready).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('room-start').click();
    await expectScreen(page, 'game');
  });

  test('joining an open match shows the room without a start button for guests', async ({ page }) => {
    await open(page, 'lobby');
    await page.getByTestId('lobby-join-m1').click();
    await expectScreen(page, 'room');
    await expect(page.getByTestId('room-start')).toBeHidden();
    await page.getByTestId('room-leave').click();
    await expectScreen(page, 'lobby');
  });

  test('overlap audit: lobby, create dialog and room at four widths', async ({ page }) => {
    await open(page, 'lobby');
    await auditAtWidths(page, 'lobby', async p => {
      await expect(p.getByTestId('lobby-join-m1')).toBeVisible();
    });
    await auditAtWidths(page, 'lobby-create', async p => {
      if (!(await p.getByTestId('create-dialog').isVisible())) await p.getByTestId('lobby-create').click();
      await expect(p.getByTestId('create-dialog')).toBeVisible();
    });
    await page.getByTestId('create-submit').click();
    await expectScreen(page, 'room');
    await auditAtWidths(page, 'room', async p => {
      await expect(p.getByTestId('room-members')).toBeVisible();
    });
  });
});

test.describe('loadout', () => {
  test('search, filter, details drawer and equip', async ({ page }) => {
    await open(page, 'loadout');
    await expect(page.getByTestId('loadout-item-preset:shotgun')).toBeVisible();
    await page.getByTestId('loadout-search').fill('zzzz');
    await expect(page.getByTestId('loadout-empty')).toBeVisible();
    await page.getByTestId('loadout-clear').click();
    await expect(page.getByTestId('loadout-item-preset:shotgun')).toBeVisible();
    await page.getByTestId('loadout-item-preset:shotgun').click();
    await expect(page.getByTestId('loadout-drawer')).toBeVisible();
    await page.getByTestId('loadout-equip-secondary').click();
    await expect.poll(() => page.evaluate(() => window.__pw!.ui!.ctx.bridge.loadout.get().secondary)).toBe('preset:shotgun');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('loadout-drawer')).toBeHidden();
    await expect(page.getByTestId('loadout-slot-secondary')).toContainText('Espresso 12');
    await page.getByTestId('loadout-tabs-characters').click();
    await expect(page.getByTestId('loadout-item-starter:ghost')).toBeVisible();
  });

  test('overlap audit: weapons, characters and drawer at four widths', async ({ page }) => {
    await open(page, 'loadout');
    await auditAtWidths(page, 'loadout-weapons', async p => {
      await expect(p.getByTestId('loadout-item-preset:rifle')).toBeVisible();
    });
    await auditAtWidths(page, 'loadout-drawer', async p => {
      if (!(await p.getByTestId('loadout-drawer').isVisible())) await p.getByTestId('loadout-item-preset:rifle').click();
      await expect(p.getByTestId('loadout-drawer')).toBeVisible();
    });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('loadout-drawer')).toBeHidden();
    await page.getByTestId('loadout-tabs-characters').click();
    await auditAtWidths(page, 'loadout-characters', async p => {
      await expect(p.getByTestId('loadout-item-starter:barista')).toBeVisible();
    });
  });
});

test.describe('settings', () => {
  test('rebinds a key, persists settings and applies reduced motion', async ({ page }) => {
    await gotoUi(page);
    await page.evaluate(() => window.__pw!.ui!.openSettings());
    await page.getByTestId('settings-tabs-keys').click();
    await page.getByTestId('settings-key-reload').click();
    await page.keyboard.press('KeyT');
    await expect(page.getByTestId('settings-key-reload')).toContainText('T');
    await page.getByTestId('settings-key-interact').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('settings')).toBeVisible();
    await expect(page.getByTestId('settings-key-interact')).toContainText('E');
    await page.getByTestId('settings-tabs-controls').click();
    await page.getByTestId('settings-invert-y').click();
    await page.getByTestId('settings-tabs-a11y').click();
    await page.getByTestId('settings-motion-reduce').click();
    await expect(page.getByTestId('ui-root')).toHaveAttribute('data-motion', 'reduce');
    await page.getByTestId('settings-done').click();
    await expect(page.getByTestId('settings')).toBeHidden();
    await page.reload();
    await page.waitForFunction(() => !!window.__pw?.ui);
    const saved = await page.evaluate(() => window.__pw!.ui!.ctx.settings.get());
    expect(saved.keys.reload).toBe('KeyT');
    expect(saved.invertY).toBe(true);
    expect(saved.motion).toBe('reduce');
  });

  test('overlap audit: every tab at four widths', async ({ page }) => {
    await gotoUi(page);
    for (const tab of ['controls', 'graphics', 'audio', 'keys', 'a11y']) {
      await auditAtWidths(page, `settings-${tab}`, async p => {
        if (!(await p.getByTestId('settings').isVisible())) await p.evaluate(() => window.__pw!.ui!.openSettings());
        await p.getByTestId(`settings-tabs-${tab}`).click();
        await settle(p);
      });
    }
  });
});

test.describe('in game', () => {
  test('HUD reacts to hits, damage, ammo, sprint, interact and the scoreboard key', async ({ page }) => {
    await gotoUi(page, { autoplay: '0' });
    await startMockMatch(page);
    await expect(page.getByTestId('hud')).toBeVisible();
    await expect(page.getByTestId('hud-wave')).toBeVisible();
    await page.mouse.click(640, 400);
    await expect(page.getByTestId('hud-hitmarker')).toHaveAttribute('data-kind', /body|head|kill/);
    await mockCall(page, 'game', 'damage', 30, 1.2);
    await expect(page.getByTestId('hud-damage-dir').locator('*').first()).toBeAttached();
    await mockCall(page, 'game', 'zombieKilled', 'Mochi', true);
    await expect(page.getByTestId('hud-killfeed')).toContainText('Shambler');
    await mockCall(page, 'game', 'setInteract', { key: 'KeyE', label: 'Open door' });
    await expect(page.getByTestId('hud-interact')).toContainText('Open door');
    await page.keyboard.down('Tab');
    await expect(page.getByTestId('scoreboard')).toBeVisible();
    await page.keyboard.up('Tab');
    await expect(page.getByTestId('scoreboard')).toBeHidden();
  });

  test('pause, death with countdown and respawn, end of match with next steps', async ({ page }) => {
    await gotoUi(page, { autoplay: '0' });
    await startMockMatch(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause')).toBeVisible();
    await page.getByTestId('pause-resume').click();
    await expect(page.getByTestId('pause')).toBeHidden();
    await mockCall(page, 'game', 'die', 'Rotten Rex', true);
    await expect(page.getByTestId('death')).toBeVisible();
    await expect(page.getByTestId('death-countdown')).toBeVisible();
    await expect(page.getByTestId('death-respawn')).toBeDisabled();
    await expect(page.getByTestId('death-respawn')).toBeEnabled({ timeout: 6_000 });
    await page.getByTestId('death-respawn').click();
    await expect(page.getByTestId('death')).toBeHidden();
    await mockCall(page, 'game', 'endMatch', 'survived');
    await expect(page.getByTestId('end')).toBeVisible();
    await expect(page.getByTestId('end-table')).toContainText('Stray');
    await expect(page.getByTestId('end-again')).toBeVisible();
    await expect(page.getByTestId('end-loadout')).toBeVisible();
    await page.getByTestId('end-menu').click();
    await expectScreen(page, 'landing');
  });

  test('pause-menu forge: forge mid-match, keep playing, equip from the HUD toast', async ({ page }) => {
    await gotoUi(page, { autoplay: '0', forge: '0', forgeStep: '700' });
    await startMockMatch(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-forge')).toBeVisible();
    await page.getByTestId('pause-forge-suggestion-1').click();
    await expect(page.getByTestId('pause-forge-prompt')).not.toHaveValue('');
    await page.getByTestId('pause-forge-prompt').fill('rusty bone saw shotgun');
    await page.getByTestId('pause-forge-submit').click();
    await expect(page.getByTestId('pause-forge-progress')).toBeVisible();
    await expect(page.getByTestId('pause-forge-progress')).toHaveAttribute('data-state', 'running');
    await page.getByTestId('pause-forge-resume').click();
    await expect(page.getByTestId('pause')).toBeHidden();
    await expect(page.getByTestId('hud-forge')).toBeVisible();
    await expect(page.getByTestId('hud-forge-detail')).toContainText('rusty bone saw shotgun');
    await expect(page.getByTestId('hud-forge-equip')).toContainText('Equip now', { timeout: 20_000 });
    await page.keyboard.press('KeyF');
    await expect(page.getByTestId('hud-forge-detail')).toContainText('Equipped', { timeout: 10_000 });
    await expect.poll(() => page.evaluate(() => (window.__pw!.mock as unknown as { bridge: { loadout: { get(): { primary: string } } } }).bridge.loadout.get().primary)).toMatch(/^forged:/);
    await expect(page.getByTestId('hud-forge')).toBeHidden({ timeout: 6_000 });
  });

  test('pause-menu forge: preview and equip inside the menu, F opens it, errors offer a retry', async ({ page }) => {
    await gotoUi(page, { autoplay: '0', forge: '0' });
    await startMockMatch(page);
    await page.keyboard.press('KeyF');
    await expect(page.getByTestId('pause')).toBeVisible();
    await expect(page.getByTestId('pause-forge-prompt')).toBeFocused();
    await page.getByTestId('pause-forge-prompt').fill('fail');
    await page.getByTestId('pause-forge-submit').click();
    await expect(page.getByTestId('pause-forge-error')).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('pause-forge-retry')).toBeVisible();
    await page.getByTestId('pause-forge-edit').click();
    await page.getByTestId('pause-forge-prompt').fill('bone pistol');
    await page.getByTestId('pause-forge-prompt').press('Enter');
    await expect(page.getByTestId('pause-forge-preview')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('pause-forge-name')).not.toBeEmpty();
    await page.getByTestId('pause-forge-equip').click();
    await expect(page.getByTestId('pause-forge-done')).toBeVisible();
    await expect(page.getByTestId('pause-forge-new')).toBeVisible();
    await page.getByTestId('pause-forge-done-resume').click();
    await expect(page.getByTestId('pause')).toBeHidden();
  });

  test('forge entry points: landing CTA, loadout slot and end of match', async ({ page }) => {
    await gotoUi(page);
    await expect(page.getByTestId('landing-forge')).toBeVisible();
    await expect(page.getByTestId('landing-forge-submit')).toBeDisabled();
    await page.getByTestId('landing-forge-prompt').fill('bone pistol');
    await page.getByTestId('landing-forge-submit').click();
    await expectScreen(page, 'forge');
    await expect(page.getByTestId('forge-equip')).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => window.__pw!.ui!.go('loadout'));
    await expectScreen(page, 'loadout');
    await page.getByTestId('loadout-forge-new').click();
    await expectScreen(page, 'forge');
    await gotoUi(page, { autoplay: '0' });
    await startMockMatch(page);
    await mockCall(page, 'game', 'endMatch', 'survived');
    await expect(page.getByTestId('end')).toBeVisible();
    await page.getByTestId('end-forge').click();
    await expectScreen(page, 'forge');
  });

  test('overlap audit: pause forge and HUD forge toast at four widths', async ({ page }) => {
    await gotoUi(page, { autoplay: '0', forge: '0', forgeStep: '15000' });
    await startMockMatch(page);
    await page.keyboard.press('Escape');
    await auditAtWidths(page, 'pause-forge-idle', async p => {
      await expect(p.getByTestId('pause-forge-prompt')).toBeVisible();
    });
    await page.getByTestId('pause-forge-prompt').fill('haunted espresso machine gun');
    await page.getByTestId('pause-forge-submit').click();
    await auditAtWidths(page, 'pause-forge', async p => {
      await expect(p.getByTestId('pause-forge-progress')).toBeVisible();
    });
    await page.getByTestId('pause-forge-resume').click();
    await auditAtWidths(page, 'hud-forge', async p => {
      await expect(p.getByTestId('hud-forge')).toBeVisible();
    });
    await gotoUi(page, { autoplay: '0', forge: '0', forgeStep: '20' });
    await startMockMatch(page);
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-forge-prompt').fill('bone pistol');
    await page.getByTestId('pause-forge-submit').click();
    await auditAtWidths(page, 'pause-forge-ready', async p => {
      await expect(p.getByTestId('pause-forge-equip')).toBeVisible();
    });
    await page.keyboard.press('Escape');
    await auditAtWidths(page, 'hud-forge-ready', async p => {
      await expect(p.getByTestId('hud-forge-equip')).toContainText('Equip now');
    });
  });

  test('test range has its own exits', async ({ page }) => {
    await gotoUi(page, { autoplay: '0' });
    await startMockMatch(page, 'range');
    await expect(page.getByTestId('hud-mode')).toContainText(/range/i);
    await page.getByTestId('range-loadout').click();
    await expectScreen(page, 'loadout');
    await page.evaluate(() => window.__pw!.ui!.go('game'));
    await page.getByTestId('range-exit').click();
    await expectScreen(page, 'landing');
  });

  test('HUD flush stays under half a millisecond', async ({ page }) => {
    await gotoUi(page, { autoplay: '0' });
    await startMockMatch(page);
    const avg = await page.evaluate(async () => {
      const ui = window.__pw!.ui!;
      ui.hudPerf.reset();
      const hud = ui.ctx.game.hud;
      for (let i = 0; i < 240; i++) {
        const cur = hud.get();
        hud.set({ ...cur, hp: 100 - (i % 90), ammo: i % 30, stamina: (i % 10) / 10, ping: 30 + (i % 40), fps: 100 + (i % 20), zombiesLeft: 50 - (i % 50) });
        await new Promise(r => requestAnimationFrame(() => r(null)));
      }
      return { avg: ui.hudPerf.avg(), flushes: ui.hudPerf.flushes, max: ui.hudPerf.maxMs };
    });
    expect(avg.flushes).toBeGreaterThan(100);
    expect(avg.avg).toBeLessThan(0.5);
  });

  test('overlap audit: HUD, scoreboard, pause, death, end and range at four widths', async ({ page }) => {
    await gotoUi(page, { autoplay: '0' });
    await startMockMatch(page);
    await mockCall(page, 'game', 'zombieKilled', 'Mochi', true);
    await mockCall(page, 'game', 'damage', 20, -0.8);
    await mockCall(page, 'game', 'setInteract', { key: 'KeyE', label: 'Open door' });
    await auditAtWidths(page, 'hud', async p => {
      await expect(p.getByTestId('hud')).toBeVisible();
    });
    await auditAtWidths(page, 'pause', async p => {
      if (!(await p.getByTestId('pause').isVisible())) await p.keyboard.press('Escape');
      await expect(p.getByTestId('pause')).toBeVisible();
    });
    await page.getByTestId('pause-resume').click();
    await expect(page.getByTestId('pause')).toBeHidden();
    await auditAtWidths(page, 'scoreboard', async p => {
      await p.keyboard.up('Tab');
      await p.keyboard.down('Tab');
      await expect(p.getByTestId('scoreboard')).toBeVisible();
    });
    await page.keyboard.up('Tab');
    await mockCall(page, 'game', 'die', 'Rotten Rex', true);
    await auditAtWidths(page, 'death', async p => {
      await expect(p.getByTestId('death')).toBeVisible();
    });
    await expect(page.getByTestId('death-respawn')).toBeEnabled({ timeout: 6_000 });
    await page.getByTestId('death-respawn').click();
    await mockCall(page, 'game', 'endMatch', 'survived');
    await auditAtWidths(page, 'end', async p => {
      await expect(p.getByTestId('end')).toBeVisible();
    });
    await page.getByTestId('end-menu').click();
    await expectScreen(page, 'landing');
    await startMockMatch(page, 'range');
    await auditAtWidths(page, 'range', async p => {
      await expect(p.getByTestId('range-exit')).toBeVisible();
    });
  });
});
