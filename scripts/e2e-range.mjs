#!/usr/bin/env node
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { BALANCE_TABLE, HIT_ZONE_BODY, HIT_ZONE_HEAD, archetypeOf, expectedShotDamage, falloffMult, hitDamage } from '../shared/src/index.ts';
import { freePort } from './lib/spacetime.mjs';
import { repoRoot, runProc, startProc, stopProc, waitHttp } from './lib/procs.mjs';

const OUT = process.env.E2E_RANGE_OUT || join(process.env.E2E_OUT || join(homedir(), 'orchestra-hack-e2e'), 'range');
const VIEW = { width: 1280, height: 720 };
const LAUNCH_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
const ONLY = process.env.E2E_RANGE_ONLY ? new Set(process.env.E2E_RANGE_ONLY.split(',')) : null;

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (f.endsWith('.png')) rmSync(join(OUT, f));
const logPath = join(OUT, 'e2e-range.log');
const procLog = join(OUT, 'processes.log');
writeFileSync(logPath, '');
writeFileSync(procLog, '');
const t0 = Date.now();
const result = { ok: false, steps: [], weapons: [], consoleErrors: [], screenshots: [], fps: null, failure: null };
const procs = [];
let browser = null;
const tmp = mkdtempSync(join(tmpdir(), 'oh-e2e-range-'));

function log(msg) {
  const line = `[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${msg}`;
  console.log(line);
  appendFileSync(logPath, line + '\n');
}

function step(name, data = {}) {
  result.steps.push({ name, ...data });
  log(`ok: ${name}${Object.keys(data).length ? ' ' + JSON.stringify(data) : ''}`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(`assertion failed: ${msg}`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function teardown() {
  if (browser) await browser.close().catch(() => undefined);
  for (const p of procs.reverse()) await stopProc(p).catch(() => undefined);
  rmSync(tmp, { recursive: true, force: true });
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    teardown().finally(() => process.exit(130));
  });
}

function safeEnv(extra) {
  const env = { ...process.env, ...extra };
  for (const k of ['ANTHROPIC_API_KEY', 'FAL_KEY', 'OPENAI_API_KEY', 'BLENDKIT_API_KEY']) delete env[k];
  return env;
}

async function rg(page, expr, arg) {
  return page.evaluate(([e, a]) => {
    const fn = new Function('rg', 'arg', `return (${e})(rg, arg);`);
    return fn(window.__range, a);
  }, [expr, arg]);
}

async function shot(page, name) {
  const file = join(OUT, `${name}.png`);
  await page.screenshot({ path: file, timeout: 120000 });
  result.screenshots.push(file);
  log(`screenshot ${file}`);
}

function attachConsole(page) {
  page.on('console', msg => {
    if (msg.type() === 'error') {
      result.consoleErrors.push(msg.text());
      log(`console error ${msg.text()}`);
    }
  });
  page.on('pageerror', err => {
    result.consoleErrors.push(`pageerror ${err.message}`);
    log(`page error ${err.message}`);
  });
}

function mean(xs) {
  return xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length);
}

function std(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - 1));
}

function pelletFormula(w, hit) {
  const body = hit.pellets - hit.headPellets;
  return w.damage * falloffMult(w, hit.dist) * (body + hit.headPellets * w.headMult);
}

async function testWeapon(page, wpn, shotIndex) {
  const w = wpn.stats;
  const arch = archetypeOf(w);
  const dist = BALANCE_TABLE[arch].envelope.refRange;
  const equipped = await rg(page, '(rg, k) => rg.equip(k)', wpn.key);
  const st = await rg(page, 'rg => rg.state()');
  assert(st.weaponKey === wpn.key, `${wpn.key} equipped`);
  if (wpn.glbUrl) assert(equipped && st.glbLoaded === wpn.glbUrl, `${wpn.key} GLB loaded (${st.glbLoaded})`);
  await rg(page, '(rg, a) => rg.stand(-4.5, -10 + a, 0)', dist);
  await rg(page, 'rg => rg.resetTargets()');
  await rg(page, 'rg => rg.clearNumbers()');
  const n = w.rpm < 100 ? 8 : 16;
  const per = [];
  let exactChecked = 0;
  for (let i = 0; i < n; i++) {
    await rg(page, 'rg => { rg.resetTargets(); rg.refill(); }');
    await rg(page, '(rg) => rg.aimAt("t10", "body")');
    const before = (await rg(page, 'rg => rg.numbers()')).length;
    const rep = await rg(page, 'rg => rg.fire()');
    assert(rep.ok, `${wpn.key} shot ${i} fired (${rep.reason})`);
    const hit = rep.hits.find(h => h.targetId === 't10' && !h.splash);
    const splash = rep.hits.filter(h => h.targetId === 't10' && h.splash).reduce((s, h) => s + h.damage, 0);
    per.push((hit ? hit.damage : 0) + splash);
    const nums = (await rg(page, 'rg => rg.numbers()')).slice(before).filter(x => x.targetId === 't10');
    const shown = nums.reduce((s, x) => s + x.value, 0);
    assert(Math.abs(shown - per[per.length - 1]) < 0.15, `${wpn.key} damage numbers ${JSON.stringify(nums.map(x => x.text))} show the shot damage ${per[per.length - 1]}`);
    if (hit) {
      const f = w.pellets === 1 ? hitDamage(w, hit.dist, hit.zone) : pelletFormula(w, hit);
      const tol = w.pellets === 1 ? 0.06 : Math.max(0.3, f * 0.03);
      assert(Math.abs(hit.damage - f) <= tol, `${wpn.key} hit damage ${hit.damage} matches the shared formula ${f.toFixed(2)} (zone ${hit.zone}, ${hit.pellets} pellets, ${hit.dist.toFixed(2)} m)`);
      exactChecked++;
    }
  }
  const predicted = expectedShotDamage(w, dist, 'body');
  const m = mean(per);
  const tol = Math.max(predicted * 0.12, (2.5 * std(per)) / Math.sqrt(per.length) + 0.5);
  assert(Math.abs(m - predicted) <= tol, `${wpn.key} mean damage per shot ${m.toFixed(1)} within ${tol.toFixed(1)} of predicted ${predicted.toFixed(1)} at ${dist} m`);
  let head = null;
  await rg(page, 'rg => { rg.resetTargets(); rg.refill(); }');
  await rg(page, '(rg) => rg.aimAt("t10", "head")');
  const hrep = await rg(page, 'rg => rg.fire()');
  const hh = hrep.hits.find(h => h.targetId === "t10" && !h.splash);
  if (hh) {
    head = { damage: hh.damage, zone: hh.zone, headPellets: hh.headPellets };
    if (w.pellets === 1 && hh.zone === HIT_ZONE_HEAD) assert(Math.abs(hh.damage - hitDamage(w, hh.dist, HIT_ZONE_HEAD)) <= 0.06, `${wpn.key} headshot damage ${hh.damage} = damage x headMult x falloff`);
  }
  if (w.pellets === 1 && w.spreadDeg <= 0.5 && dist <= 10) assert(hh && hh.zone === HIT_ZONE_HEAD, `${wpn.key} precise headshot lands in the head zone ${JSON.stringify(hrep).slice(0, 600)}`);
  const rec = { key: wpn.key, name: w.name, source: wpn.source, archetype: arch, dist, shots: per.length, meanDamage: +m.toFixed(2), predicted: +predicted.toFixed(2), tolerance: +tol.toFixed(2), exactChecked, head, bodyZone: HIT_ZONE_BODY };
  result.weapons.push(rec);
  log(`weapon ${wpn.key} [${arch}] ${dist} m: mean ${m.toFixed(1)} vs predicted ${predicted.toFixed(1)} (tol ${tol.toFixed(1)}), ${exactChecked}/${per.length} hits matched the formula, head ${head ? head.damage : 'miss'}`);
  if (shotIndex) {
    await rg(page, 'rg => { rg.resetTargets(); rg.refill(); rg.aimAt("t10", "body"); }');
    await rg(page, 'rg => rg.fire()');
    await sleep(120);
    await shot(page, `weapon-${String(shotIndex).padStart(2, '0')}-${wpn.key.replace(/[^a-z0-9]+/gi, '-')}`);
  }
}

async function main() {
  log(`e2e:range output: ${OUT}`);
  const viteJs = join(repoRoot, 'client', 'node_modules', 'vite', 'bin', 'vite.js');
  await runProc('vite-build', process.execPath, [viteJs, 'build'], { cwd: join(repoRoot, 'client'), logFile: procLog });
  step('client production build');
  const forgePort = await freePort();
  const noKeys = join(tmp, 'no-keys');
  mkdirSync(noKeys, { recursive: true });
  const forge = startProc('forge', process.execPath, ['forge/src/main.ts'], {
    env: safeEnv({ FORGE_MOCK: '1', FORGE_KIT_LIVE: '0', FORGE_IMG3D: 'off', FORGE_PORT: String(forgePort), FORGE_HOST: '127.0.0.1', PW_ENV_DIR: noKeys, FORGE_COST_LOG: join(tmp, 'cost.jsonl'), FORGE_CACHE_DIR: join(tmp, 'cache') }),
    logFile: procLog,
  });
  procs.push(forge);
  const health = await (await waitHttp(`http://127.0.0.1:${forgePort}/api/forge/health`, 30000)).json();
  step('forge up in mock mode for the starter library', { mock: health.mock });
  const clientPort = await freePort();
  const preview = startProc('preview', process.execPath, [viteJs, 'preview', '--port', String(clientPort), '--strictPort', '--host', '127.0.0.1'], {
    cwd: join(repoRoot, 'client'),
    env: { FORGE_URL: `http://127.0.0.1:${forgePort}`, CLIENT_HOST: '127.0.0.1' },
    logFile: procLog,
  });
  procs.push(preview);
  const origin = `http://127.0.0.1:${clientPort}`;
  await waitHttp(`${origin}/range.html`, 30000);
  step('client preview served', { port: clientPort });

  browser = await chromium.launch({ headless: process.env.E2E_HEADED !== '1', args: LAUNCH_ARGS });
  const context = await browser.newContext({ viewport: VIEW });
  const page = await context.newPage();
  attachConsole(page);

  for (const entry of ['/play.html?range=1&e2e=1', '/harness.html?range=1&e2e=1']) {
    await page.goto(`${origin}${entry}`);
    await page.waitForURL(u => u.pathname === '/range.html', { timeout: 60000 });
    const u = new URL(page.url());
    assert(u.searchParams.get('e2e') === '1' && u.searchParams.has('from'), `redirect keeps params (${page.url()})`);
    step(`?range=1 on ${entry.split('?')[0]} opens the range`, { url: u.pathname + u.search });
  }
  await page.waitForFunction(() => !!window.__range && window.__range.ready === true, null, { timeout: 180000, polling: 250 });
  const hookUrl = await page.evaluate(() => window.corgiRange && window.corgiRange.href());
  assert(typeof hookUrl === 'string' && hookUrl.startsWith('/range.html'), `window.corgiRange hook (${hookUrl})`);
  const back = await page.getAttribute('[data-testid="range-back"]', 'href');
  assert(back && back.startsWith('/') && !back.startsWith('/range.html'), `back to menu link (${back})`);
  step('range ready with hooks', { corgiRange: hookUrl, back });

  const weapons = await rg(page, 'rg => rg.weapons()');
  const bySource = {};
  for (const w of weapons) bySource[w.source] = (bySource[w.source] || 0) + 1;
  assert(bySource.preset >= 3 && bySource.starter === 5 && bySource.forge >= 10, `rack has presets, starters and the forge library ${JSON.stringify(bySource)}`);
  const rackItems = await page.locator('[data-testid="range-rack-item"]').count();
  assert(rackItems === weapons.length, `rack lists every weapon (${rackItems}/${weapons.length})`);
  step('weapon rack', bySource);

  const st0 = await rg(page, 'rg => rg.state()');
  const markers = st0.targets.filter(t => t.kind === 'static').map(t => Math.round(st0.pos.z - t.z));
  assert(JSON.stringify(markers) === JSON.stringify([10, 25, 50]), `static dummies at the 10/25/50 m markers (${markers})`);
  await rg(page, 'rg => rg.resetFrameStats()');
  await sleep(2500);
  await shot(page, 'range-overview');
  const fs = await rg(page, 'rg => rg.frameStats()');
  const st1 = await rg(page, 'rg => rg.state()');
  result.fps = { ...fs, render: st1.render };
  log(`fps: ${fs.fps.toFixed(1)} avg (${fs.avgMs.toFixed(1)} ms, p95 ${fs.p95Ms.toFixed(1)} ms) over ${fs.samples} frames, ${st1.render.calls} draw calls, ${st1.render.triangles} triangles (SwiftShader software rendering)`);
  assert(st1.render.calls < 250, `draw calls stay low (${st1.render.calls})`);
  step('scene budget', { calls: st1.render.calls, triangles: st1.render.triangles, fps: +fs.fps.toFixed(1) });

  await rg(page, 'rg => rg.zombie(false)');
  const testList = weapons.filter(w => (ONLY ? ONLY.has(w.key) : true) && (w.source === 'preset' || w.source === 'starter' || w.source === 'forge'));
  const shotFor = new Set();
  const seenArch = new Set();
  for (const w of testList) {
    const a = archetypeOf(w.stats);
    if (!seenArch.has(a)) {
      seenArch.add(a);
      shotFor.add(w.key);
    }
  }
  let idx = 0;
  for (const w of testList) {
    await testWeapon(page, w, shotFor.has(w.key) ? ++idx : 0);
  }
  step('every starter weapon fired with damage numbers matching the shared formula and the predicted values', { weapons: testList.length });

  await rg(page, '(rg, k) => rg.equip(k)', 'preset:rifle');
  await rg(page, 'rg => { rg.stand(0, 0, 0); rg.resetTargets(); rg.refill(); }');
  let railHits = 0;
  for (let i = 0; i < 6; i++) {
    await rg(page, 'rg => rg.refill()');
    const r = await rg(page, 'rg => rg.fire({ target: "rail18", zone: "body" })');
    if (r.hits.some(h => h.targetId === 'rail18')) railHits++;
  }
  assert(railHits >= 3, `moving rail target hit (${railHits}/6)`);
  await shot(page, 'rail-target');
  step('moving target on a rail', { hits: railHits });

  await rg(page, 'rg => { rg.resetTargets(); rg.stand(0, 0, 0); rg.refill(); }');
  let killed = null;
  for (let i = 0; i < 30 && !killed; i++) {
    await rg(page, 'rg => { rg.refill(); rg.aimAt("t10", "body"); }');
    await rg(page, 'rg => rg.fire()');
    const s = await rg(page, 'rg => rg.state()');
    killed = s.targets.find(t => t.id === 't10').lastKill;
  }
  assert(killed, 'rifle kills the 10 m dummy');
  await sleep(400);
  const measured = await rg(page, 'rg => rg.state()');
  assert(/TTK measured[\d.]+ s vs [\d.]+ s/.test(measured.measuredPanel), `measured vs predicted readout (${measured.measuredPanel})`);
  step('measured TTK vs predicted', { ttk: +killed.ttk.toFixed(3), shots: killed.shots, panel: measured.measuredPanel });
  await shot(page, 'ttk-readout');

  await rg(page, 'rg => rg.zombie(true)');
  assert(await rg(page, 'rg => rg.setZombieTier("wave1")'), 'zombie tier set');
  const z0 = (await rg(page, 'rg => rg.state()')).targets.find(t => t.kind === 'zombie');
  await sleep(1500);
  const z1 = (await rg(page, 'rg => rg.state()')).targets.find(t => t.kind === 'zombie');
  assert(z1.dist < z0.dist - 0.3, `dummy zombie walks toward the player (${z0.dist.toFixed(2)} -> ${z1.dist.toFixed(2)} m)`);
  let zkill = null;
  for (let i = 0; i < 40 && !zkill; i++) {
    await rg(page, 'rg => rg.refill()');
    await rg(page, 'rg => rg.fire({ target: "zombie", zone: "body" })');
    zkill = (await rg(page, 'rg => rg.state()')).targets.find(t => t.kind === 'zombie').lastKill;
  }
  assert(zkill, 'dummy zombie killed');
  await shot(page, 'zombie-down');
  step('dummy zombie walks in and dies', { maxHp: z1.maxHp, ttk: +zkill.ttk.toFixed(3), shots: zkill.shots });

  await rg(page, 'rg => rg.stand(-7.5, 3.2, Math.PI)');
  await sleep(600);
  await shot(page, 'weapon-rack');

  assert(result.consoleErrors.length === 0, `no console errors (${result.consoleErrors.length}): ${result.consoleErrors.slice(0, 5).join(' | ')}`);
  step('no console errors');
  result.ok = true;
}

let code = 0;
try {
  await main();
} catch (e) {
  code = 1;
  result.failure = e instanceof Error ? e.stack || e.message : String(e);
  log(`FAILED: ${result.failure}`);
}
const reportTmp = join(OUT, 'e2e-range.json.tmp');
writeFileSync(reportTmp, JSON.stringify(result, null, 2));
renameSync(reportTmp, join(OUT, 'e2e-range.json'));
await teardown();
log(code === 0 ? `E2E RANGE PASSED in ${((Date.now() - t0) / 1000).toFixed(1)}s` : 'E2E RANGE FAILED');
process.exit(code);
