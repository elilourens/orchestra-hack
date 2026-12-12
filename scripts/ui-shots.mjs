#!/usr/bin/env node
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const { values: flags } = parseArgs({
  options: {
    base: { type: 'string', default: process.env.BASE_URL ?? 'http://127.0.0.1:5173' },
    out: { type: 'string', default: resolve('ui-shots') },
    widths: { type: 'string', default: '1280,375' },
    only: { type: 'string', default: '' },
    css: { type: 'string', default: '' },
  },
});

const out = resolve(flags.out);
mkdirSync(out, { recursive: true });
const widths = flags.widths.split(',').map(Number).filter(Boolean);
const heights = { 375: 812, 768: 1024, 1280: 800, 1920: 1080 };
const only = flags.only ? new Set(flags.only.split(',')) : null;

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

async function ui(page, query = '') {
  await page.goto(`${flags.base}/ui.html?forge=0${query ? `&${query}` : ''}`);
  await page.waitForFunction(() => !!window.__pw?.ui);
  if (flags.css) await page.addStyleTag({ content: flags.css });
  await page.evaluate(() => document.fonts.ready);
}

async function settle(page, ms = 350) {
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
  await page.waitForTimeout(ms);
}

async function mock(page, target, method, ...args) {
  await page.evaluate(([t, m, a]) => {
    const out = window.__pw.mock[t][m](...a);
    return out instanceof Promise ? out.then(() => null) : null;
  }, [target, method, args]);
}

async function match(page, kind = 'match') {
  await page.evaluate(async k => {
    const u = window.__pw.ui;
    if (k === 'range') {
      await u.ctx.game.start({ kind: 'range', matchId: null, mapId: 'corgi-horror', mode: 'zombies' });
      u.ctx.go('game', { kind: 'range' });
    } else await u.ctx.playMatch('m1');
  }, kind);
  await page.getByTestId('screen-game').waitFor();
}

async function forge(page, prompt) {
  await page.getByTestId('forge-prompt').fill(prompt);
  await page.getByTestId('forge-submit').click();
  await page.getByTestId('forge-equip').waitFor({ timeout: 20000 });
}

const SCENES = {
  landing: async p => ui(p),
  loading: async p => {
    await ui(p, 'load=60000');
    await p.evaluate(() => void window.__pw.ui.ctx.playMatch('m1'));
    await p.getByTestId('loading').waitFor();
  },
  'conn-banner': async p => {
    await ui(p);
    await p.evaluate(() => window.__pw.mock.bridge.connection.set({ kind: 'offline', reason: 'the connection to the game server dropped' }));
  },
  error: async p => ui(p, 'fail=1'),
  lobby: async p => ui(p, 'screen=lobby'),
  'lobby-create': async p => {
    await ui(p, 'screen=lobby');
    await p.getByTestId('lobby-create').click();
    await p.getByTestId('create-dialog').waitFor();
  },
  room: async p => {
    await ui(p, 'screen=lobby');
    await p.getByTestId('lobby-join-m1').click();
    await p.getByTestId('screen-room').waitFor();
  },
  'forge-idle': async p => ui(p, 'screen=forge'),
  'forge-options': async p => {
    await ui(p, 'screen=forge');
    await p.getByTestId('forge-advanced-toggle').click();
    await p.getByTestId('forge-generator').waitFor();
  },
  'forge-working': async p => {
    await ui(p, 'screen=forge&forgeStep=900');
    await p.getByTestId('forge-prompt').fill('rusty bone saw shotgun');
    await p.getByTestId('forge-submit').click();
    await p.locator('[data-testid="forge-progress-in_progress"][data-state="active"]').waitFor({ timeout: 20000 });
    await p.waitForTimeout(900);
  },
  'forge-result': async p => {
    await ui(p, 'screen=forge');
    await forge(p, 'rusty bone saw shotgun');
  },
  'forge-done': async p => {
    await ui(p, 'screen=forge');
    await forge(p, 'rusty bone saw shotgun');
    await p.getByTestId('forge-equip').click();
    await p.getByTestId('forge-done').waitFor();
  },
  'character-idle': async p => ui(p, 'screen=character'),
  'character-working': async p => {
    await ui(p, 'screen=character&forgeStep=900');
    await p.getByTestId('char-prompt').fill('plague doctor corgi');
    await p.getByTestId('char-submit').click();
    await p.locator('[data-testid="char-progress-in_progress"][data-state="active"]').waitFor({ timeout: 20000 });
    await p.waitForTimeout(900);
  },
  'character-result': async p => {
    await ui(p, 'screen=character');
    await p.getByTestId('char-prompt').fill('plague doctor corgi');
    await p.getByTestId('char-submit').click();
    await p.getByTestId('char-equip').waitFor();
  },
  'loadout-weapons': async p => ui(p, 'screen=loadout'),
  'loadout-characters': async p => {
    await ui(p, 'screen=loadout');
    await p.getByTestId('loadout-tabs-characters').click();
  },
  'loadout-drawer': async p => {
    await ui(p, 'screen=loadout');
    await p.getByTestId('loadout-item-preset:rifle').click();
    await p.getByTestId('loadout-drawer').waitFor();
  },
  'loadout-empty': async p => {
    await ui(p, 'screen=loadout');
    await p.getByTestId('loadout-search').fill('zzzz');
  },
  settings: async p => {
    await ui(p);
    await p.evaluate(() => window.__pw.ui.openSettings());
    await p.getByTestId('settings').waitFor();
  },
  'settings-keys': async p => {
    await ui(p);
    await p.evaluate(() => window.__pw.ui.openSettings());
    await p.getByTestId('settings-tabs-keys').click();
  },
  hud: async p => {
    await ui(p, 'autoplay=0');
    await match(p);
    await mock(p, 'game', 'zombieKilled', 'Mochi', true);
    await mock(p, 'game', 'damage', 20, -0.8);
    await mock(p, 'game', 'setInteract', { key: 'KeyE', label: 'Open door' });
  },
  scoreboard: async p => {
    await ui(p, 'autoplay=0');
    await match(p);
    await p.keyboard.down('Tab');
    await p.getByTestId('scoreboard').waitFor();
  },
  pause: async p => {
    await ui(p, 'autoplay=0');
    await match(p);
    await p.keyboard.press('Escape');
    await p.getByTestId('pause').waitFor();
  },
  'pause-forge': async p => {
    await ui(p, 'autoplay=0&forgeStep=900');
    await match(p);
    await p.keyboard.press('Escape');
    await p.getByTestId('pause').waitFor();
    await p.getByTestId('pause-forge-prompt').fill('haunted espresso machine gun');
    await p.getByTestId('pause-forge-submit').click();
    await p.locator('[data-testid="pause-forge-progress-in_progress"][data-state="active"]').waitFor({ timeout: 20000 });
  },
  'pause-forge-ready': async p => {
    await ui(p, 'autoplay=0&forgeStep=20');
    await match(p);
    await p.keyboard.press('Escape');
    await p.getByTestId('pause').waitFor();
    await p.getByTestId('pause-forge-prompt').fill('haunted espresso machine gun');
    await p.getByTestId('pause-forge-submit').click();
    await p.getByTestId('pause-forge-equip').waitFor({ timeout: 20000 });
  },
  'hud-forge': async p => {
    await ui(p, 'autoplay=0&forgeStep=900');
    await match(p);
    await p.keyboard.press('Escape');
    await p.getByTestId('pause').waitFor();
    await p.getByTestId('pause-forge-prompt').fill('haunted espresso machine gun');
    await p.getByTestId('pause-forge-submit').click();
    await p.getByTestId('pause-forge-resume').click();
    await p.getByTestId('hud-forge').waitFor();
    await p.waitForTimeout(1500);
  },
  death: async p => {
    await ui(p, 'autoplay=0');
    await match(p);
    await mock(p, 'game', 'die', 'Rotten Rex', true);
    await p.getByTestId('death').waitFor();
  },
  end: async p => {
    await ui(p, 'autoplay=0');
    await match(p);
    await mock(p, 'game', 'endMatch', 'survived');
    await p.getByTestId('end').waitFor();
  },
  range: async p => {
    await ui(p, 'autoplay=0');
    await match(p, 'range');
  },
  'range-page': async p => {
    await p.goto(`${flags.base}/range.html`);
    await p.waitForTimeout(2500);
  },
};

let failed = 0;
for (const [name, run] of Object.entries(SCENES)) {
  if (only && !only.has(name)) continue;
  for (const w of widths) {
    const ctx = await browser.newContext({ viewport: { width: w, height: heights[w] ?? 900 }, reducedMotion: 'reduce', colorScheme: 'dark' });
    const page = await ctx.newPage();
    try {
      await run(page);
      await settle(page);
      await page.screenshot({ path: join(out, `${name}-${w}.png`) });
    } catch (e) {
      failed += 1;
      console.error(`ui-shots: ${name} at ${w}: ${e.message.split('\n')[0]}`);
    } finally {
      await ctx.close();
    }
  }
}
await browser.close();
console.log(`ui-shots: done, ${failed} failed, in ${out}`);
