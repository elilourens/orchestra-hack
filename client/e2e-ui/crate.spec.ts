import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { expectScreen } from './helpers.ts';

const STDB_URL = process.env.STDB_URL ?? '';
const STDB_DB = process.env.STDB_DB ?? '';
const SHOTS = process.env.UI_SHOTS_DIR ?? '';

test.skip(!STDB_URL || !STDB_DB, 'needs a local SpacetimeDB (scripts/e2e-ui.mjs starts one when the spacetime CLI is installed)');

interface CrateDebugRow {
  id: string;
  crateIdx: number;
  phase: number;
  stage: string;
  prompt: string;
  source: string;
  weaponId: string;
  mine: boolean;
  mode: string;
  ring: number;
}

interface CrateDebugState {
  mapId: string;
  spots: { pos: [number, number, number]; label: string }[];
  cost: number;
  points: number;
  near: number;
  prompt: string;
  toast: string;
  toasts: string[];
  rows: CrateDebugRow[];
  stagesSeen: Record<string, string[]>;
  forgeStages: Record<string, string[]>;
  errors: string[];
}

interface GameLike {
  crates: { debugState(): CrateDebugState };
  move: { pos: { x: number; y: number; z: number } };
  slots: { primary: bigint | null };
  setKey(code: string, down: boolean): void;
  look(yaw: number, pitch: number): void;
}

interface Slot {
  net: { me?: { weaponId: bigint; alive: boolean; matchId: number }; redeploy(h: number): Promise<void> };
  loadedHost: { game: GameLike } | null;
}

function crateState(page: Page): Promise<CrateDebugState | null> {
  return page.evaluate(() => (window.__pw?.integrated as Slot | undefined)?.loadedHost?.game.crates.debugState() ?? null);
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `crate-${name}.png`) });
}

async function walkTo(page: Page, x: number, z: number, stop: number): Promise<number> {
  let d = Infinity;
  for (let i = 0; i < 160; i++) {
    d = await page.evaluate(
      ([tx, tz, s]) => {
        const g = (window.__pw?.integrated as Slot | undefined)?.loadedHost?.game;
        if (!g) return Infinity;
        const dx = tx - g.move.pos.x;
        const dz = tz - g.move.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= s) {
          g.setKey('KeyW', false);
          return dist;
        }
        g.look(Math.atan2(-dx, -dz), 0);
        g.setKey('KeyW', true);
        return dist;
      },
      [x, z, stop] as const,
    );
    if (d <= stop) return d;
    await page.waitForTimeout(100);
  }
  await page.evaluate(() => (window.__pw?.integrated as Slot | undefined)?.loadedHost?.game.setKey('KeyW', false));
  return d;
}

async function pressE(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = (window.__pw?.integrated as Slot | undefined)?.loadedHost?.game;
    g?.setKey('KeyE', true);
    g?.setKey('KeyE', false);
  });
}

test('opens a Forge Crate, streams the forge stages, takes the weapon and equips it as primary', async ({ page }) => {
  test.setTimeout(180_000);
  await page.route(/\/@vite\/client/, async route => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replaceAll('location.reload()', 'void 0') });
  });
  const q = new URLSearchParams({ stdb: STDB_URL, db: STDB_DB, fresh: '1', name: 'CrateCorgi' });
  await page.goto(`/play.html?${q.toString()}`);
  await page.waitForFunction(() => !!window.__pw?.ui);
  await expectScreen(page, 'landing');
  await expect(page.getByTestId('conn-state')).toHaveText('Connected', { timeout: 20_000 });
  const game = page.getByTestId('screen-game');
  await page.getByTestId('play').click();
  await expect(game).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId('hud-hp')).toContainText('100', { timeout: 30_000 });

  await expect.poll(async () => (await crateState(page))?.spots.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
  const st0 = (await crateState(page))!;
  expect(st0.cost).toBe(0);
  const spot = st0.spots[0]!;

  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const s = window.__pw?.integrated as Slot | undefined;
          if (!s) return 'no slot';
          try {
            await s.net.redeploy(9);
            return 'ok';
          } catch (e) {
            return String((e as Error)?.message ?? e);
          }
        }),
      { timeout: 30_000, intervals: [1000] },
    )
    .toBe('ok');
  await expect
    .poll(() => page.evaluate(() => {
      const g = (window.__pw?.integrated as Slot | undefined)?.loadedHost?.game;
      return g ? Math.hypot(g.move.pos.x + 12.25, g.move.pos.z - 8.25) : 99;
    }), { timeout: 15_000 })
    .toBeLessThan(1.5);

  const dist = await walkTo(page, spot.pos[0], spot.pos[2], 1.6);
  expect(dist).toBeLessThanOrEqual(1.6);
  await expect(page.getByTestId('crate-prompt')).toContainText('Open Forge Crate (cost 0 points)', { timeout: 10_000 });
  await shot(page, 'prompt');

  await pressE(page);
  await expect.poll(async () => (await crateState(page))?.rows.find(r => r.mine)?.id ?? '', { timeout: 15_000 }).not.toBe('');
  const useId = (await crateState(page))!.rows.find(r => r.mine)!.id;
  await expect(page.getByTestId('crate-progress')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('crate-stage')).not.toBeEmpty();
  await page.waitForTimeout(1500);
  await shot(page, 'forging');

  await expect.poll(async () => (await crateState(page))?.toast ?? '', { timeout: 60_000 }).toMatch(/^The crate forged: .+ made of .+/);
  await expect(page.getByTestId('crate-toast')).toContainText('The crate forged:');
  const st = (await crateState(page))!;
  expect(st.forgeStages[useId]).toEqual(['opening', 'concept', 'queued', 'in_progress', 'download', 'done']);
  expect(st.stagesSeen[useId]).toEqual(expect.arrayContaining(['opening', 'download']));
  const row = st.rows.find(r => r.id === useId)!;
  expect(row).toMatchObject({ phase: 1, source: 'starter', mode: 'ready' });
  expect(row.weaponId).not.toBe('0');
  expect(st.toast).toContain(row.prompt);
  expect(st.errors).toEqual([]);
  await shot(page, 'ready');

  await expect(page.getByTestId('crate-prompt')).toContainText('Take', { timeout: 5_000 });
  await pressE(page);
  await expect.poll(async () => (await crateState(page))?.rows.find(r => r.id === useId)?.phase ?? -1, { timeout: 10_000 }).toBe(2);
  await expect
    .poll(() => page.evaluate(() => {
      const s = window.__pw?.integrated as Slot | undefined;
      return [String(s?.net.me?.weaponId ?? ''), String(s?.loadedHost?.game.slots.primary ?? '')];
    }), { timeout: 10_000 })
    .toEqual([row.weaponId, row.weaponId]);
  await expect(page.getByTestId('hud-ammo')).toContainText(/\d/);
});
