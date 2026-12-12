#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { launchArgs } from './lib/e2e-common.mjs';
import { freePort, publishLocal, startLocal, stopChild, waitReady } from './lib/spacetime.mjs';
import { repoRoot } from './lib/procs.mjs';

const OUT = process.env.VFX_OUT || join(homedir(), 'Desktop', 'orchestra-hack-e2e', 'vfx');
const BASE = process.env.VFX_BASE || 'http://127.0.0.1:5173';
const QUALITY = process.env.VFX_QUALITY || 'high';
const PARTS = new Set((process.env.VFX_PARTS || 'range,horror,video').split(','));
const ONLY = process.env.VFX_ONLY ? new Set(process.env.VFX_ONLY.split(',')) : null;
const VIEW = { width: 1280, height: 720 };
const DB = 'oh-vfx-gallery';
const HIDE_RANGE_UI = '.rg-root > *:not(.rg-cross):not(.rg-marker):not(.rg-numbers) { display: none !important; }';
const SURF = ['stone', 'metal', 'wood', 'wet', 'glass', 'soft', 'flesh', 'fur'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const browsers = [];
let stdb = null;
const dataDir = mkdtempSync(join(tmpdir(), 'oh-vfx-gallery-'));

mkdirSync(OUT, { recursive: true });
const logPath = join(OUT, 'gallery.log');
writeFileSync(logPath, '');
const t0 = Date.now();
function log(msg) {
  const line = `[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${msg}`;
  console.log(line);
  createWriteStream(logPath, { flags: 'a' }).end(line + '\n');
}

function ffmpeg(args) {
  try {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
    return true;
  } catch (e) {
    log(`ffmpeg failed: ${e.message.split('\n')[0]}`);
    return false;
  }
}

function strip(files, dest) {
  const ok = files.filter(f => existsSync(f));
  if (!ok.length) return;
  const inputs = ok.flatMap(f => ['-i', f]);
  const n = ok.length;
  const scaled = ok.map((_, i) => `[${i}]scale=640:-2[s${i}]`).join(';');
  const stack = n > 1 ? `${ok.map((_, i) => `[s${i}]`).join('')}hstack=inputs=${n}` : `[s0]copy`;
  ffmpeg([...inputs, '-filter_complex', `${scaled};${stack}`, dest]);
}

function sheet(files, dest, width) {
  const ok = files.filter(f => existsSync(f));
  if (!ok.length) return;
  const pads = ok.map((_, i) => `[${i}]pad=${width}:ih:0:0:black[p${i}]`).join(';');
  const stack = ok.length > 1 ? `${ok.map((_, i) => `[p${i}]`).join('')}vstack=inputs=${ok.length}` : '[p0]copy';
  ffmpeg([...ok.flatMap(f => ['-i', f]), '-filter_complex', `${pads};${stack}`, dest]);
}

async function launch(video) {
  const b = await chromium.launch({ headless: true, args: launchArgs() });
  browsers.push(b);
  const opts = { viewport: VIEW };
  if (video) opts.recordVideo = { dir: video, size: VIEW };
  const context = await b.newContext(opts);
  const page = await context.newPage();
  page.on('pageerror', e => log(`pageerror ${e.message}`));
  page.on('console', m => {
    if (m.type() === 'error') log(`console error ${m.text()}`);
  });
  return { b, context, page };
}

function caller(page, global) {
  return (expr, arg) => page.evaluate(([e, a, g]) => new Function('h', 'arg', `return (${e})(h, arg);`)(window[g], a), [expr, arg, global]);
}

async function burst(call, n, gap, freezeAfter) {
  await call('h => h.vfxTimeScale(1)');
  const sim = freezeAfter < 1;
  const before = sim ? 0 : (await call('h => h.vfx()')).impacts;
  for (let i = 0; i < n; i++) {
    const last = i === n - 1;
    if (last && sim) {
      await sleep(gap);
      await call('h => h.vfxTimeScale(0)');
      await sleep(80);
    }
    await call('h => { if (h.refill) h.refill(); return h.fire(); }').catch(() => undefined);
    if (!last) await sleep(gap);
    else if (sim) {
      await sleep(60);
      await call('(h, dt) => h.vfxStep(dt)', freezeAfter);
      await sleep(120);
    } else {
      const until = Date.now() + 2500;
      while (Date.now() < until && (await call('h => h.vfx()')).impacts <= before) await sleep(10);
      await sleep(freezeAfter);
    }
  }
  await call('h => h.vfxTimeScale(0)');
}

async function label(page, text) {
  await page.evaluate(t => {
    let el = document.getElementById('vfx-label');
    if (!el) {
      el = document.createElement('div');
      el.id = 'vfx-label';
      el.style.cssText = 'position:fixed;left:16px;top:14px;z-index:99999;font:600 22px system-ui,sans-serif;color:#f4e7c8;background:rgba(12,10,14,0.72);padding:6px 12px;border-radius:8px;pointer-events:none';
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
}

async function capture(page, call, file, n, gap, freezeAfter, text = '') {
  await label(page, text);
  await burst(call, n, gap, freezeAfter);
  await page.screenshot({ path: file });
  await call('h => h.vfxTimeScale(1)');
}

async function rangePart() {
  const dir = join(OUT, 'range');
  mkdirSync(dir, { recursive: true });
  const { page } = await launch(null);
  await page.goto(`${BASE}/range.html?e2e=1&quality=${QUALITY}&scale=1`);
  await page.waitForFunction(() => window.__range && window.__range.ready, null, { timeout: 180000 });
  await page.addStyleTag({ content: HIDE_RANGE_UI });
  const rg = caller(page, '__range');
  const weapons = (await rg('h => h.weapons().map(w => ({ key: w.key, name: w.name, source: w.source, fireMode: w.stats.fireMode, rpm: w.stats.rpm }))')).filter(w => !ONLY || ONLY.has(w.key));
  log(`range: ${weapons.length} weapons`);
  const strips = [];
  for (const w of weapons) {
    await rg('(h, k) => h.equip(k)', w.key);
    await sleep(500);
    const proj = w.fireMode !== 'hitscan';
    const n = w.rpm >= 500 ? 6 : 3;
    const gap = Math.max(60, Math.min(260, 60000 / w.rpm));
    const freeze = proj ? 110 : /hammer|maul/i.test(w.key + w.name) ? 0.12 : 0.05;
    const files = [];
    await rg('h => { h.zombie(false); h.stand(9, -20, -Math.PI / 2); }');
    await sleep(150);
    files.push(join(dir, `${slug(w.key)}-wall.png`));
    await capture(page, rg, files.at(-1), n, gap, freeze, `${w.name} · wall`);
    await rg('h => { h.stand(0, -4, 0); h.look(Math.atan2(1.6, 3.5), Math.atan2(-1.62, 3.85)); }');
    await sleep(150);
    files.push(join(dir, `${slug(w.key)}-puddle.png`));
    await capture(page, rg, files.at(-1), n, gap, proj ? 110 : 0.045, `${w.name} · puddle`);
    await rg('h => { h.resetTargets(); h.zombie(true); h.stand(8.5, -39, 0); h.aimAt("zombie", "body"); }');
    await sleep(250);
    files.push(join(dir, `${slug(w.key)}-zombie.png`));
    await capture(page, rg, files.at(-1), n, gap, proj ? 110 : 0.045, `${w.name} · zombie`);
    await rg('h => { h.resetTargets(); h.stand(STATIC, -4, 0); h.aimAt("t10", "body"); }'.replace('STATIC', '-4.5'));
    await sleep(150);
    files.push(join(dir, `${slug(w.key)}-dummy.png`));
    await capture(page, rg, files.at(-1), n + 4, gap, proj ? 110 : 0.045, `${w.name} · corgi dummy`);
    const s = join(dir, `strip-${slug(w.key)}.png`);
    strip(files, s);
    strips.push(s);
    log(`range ${w.key}: ${JSON.stringify(await rg('h => h.vfx()').then(v => ({ add: v.additive, alpha: v.alpha, decals: v.decals })))}`);
  }
  for (let i = 0; i < strips.length; i += 6) sheet(strips.slice(i, i + 6), join(OUT, `range-sheet-${String(i / 6 + 1).padStart(2, '0')}.png`), 2560);
}

async function bestYaw(pw, want, pitch, minD, maxD) {
  let best = null;
  for (let k = 0; k < 48; k++) {
    const yaw = (k / 48) * Math.PI * 2;
    const r = await pw('(h, a) => h.probe(a.yaw, a.pitch, 14)', { yaw, pitch });
    if (!r || r.dist < minD || r.dist > maxD) continue;
    const score = (want.includes(r.surface) ? 10 : 0) - Math.abs(r.dist - (minD + maxD) / 2);
    if (!best || score > best.score) best = { yaw, pitch, score, surface: r.surface, dist: r.dist };
  }
  return best;
}

async function horrorPart() {
  const dir = join(OUT, 'horror');
  mkdirSync(dir, { recursive: true });
  const port = await freePort();
  stdb = startLocal({ port, dataDir, logStream: createWriteStream(join(OUT, 'gallery-processes.log'), { flags: 'a' }) });
  await waitReady(port);
  await publishLocal({ port, db: DB, modulePath: join(repoRoot, 'server'), clear: true });
  const { page } = await launch(null);
  await page.goto(`${BASE}/harness.html?e2e=1&stdb=ws://127.0.0.1:${port}&db=${DB}&map=corgi-horror&name=Gallery&spawn=0&mode=mixed&quality=${QUALITY}&scale=1`);
  await page.waitForFunction(() => window.__pw && window.__pw.ready, null, { timeout: 240000 });
  const pw = caller(page, '__pw');
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline && (await pw('h => h.zombies().filter(z => !z.dead).length')) < 2) await sleep(500);
  const weapons = (await pw('h => h.weapons().map(w => ({ id: w.id, name: w.name, fireMode: w.stats.fireMode, rpm: w.stats.rpm }))')).filter(w => !ONLY || ONLY.has(w.name)).filter((w, i, a) => a.findIndex(x => x.name === w.name) === i);
  log(`horror: ${weapons.length} weapons, wet zones ${JSON.stringify(await pw('h => h.wetZones().length'))}`);
  const strips = [];
  for (const w of weapons) {
    await pw('(h, id) => h.equip(id)', w.id);
    await sleep(600);
    const st = await pw('h => h.state()');
    if (!st.alive) {
      await pw('h => h.redeploy(0)');
      await sleep(800);
    }
    const proj = w.fireMode !== 'hitscan';
    const n = w.rpm >= 500 ? 6 : 3;
    const gap = Math.max(70, Math.min(260, 60000 / w.rpm));
    const files = [];
    const wall = await bestYaw(pw, [1, 2, 4], 0.02, 2.2, 7);
    if (wall) await pw('(h, a) => h.look(a.yaw, a.pitch)', wall);
    await sleep(200);
    files.push(join(dir, `${slug(w.name)}-wall.png`));
    await capture(page, pw, files.at(-1), n, gap, proj ? 110 : 0.045, `${w.name} · horror wall (${SURF[wall?.surface] ?? '?'})`);
    const floor = await bestYaw(pw, [3], -0.62, 1.5, 6);
    if (floor) await pw('(h, a) => h.look(a.yaw, a.pitch)', floor);
    await sleep(200);
    files.push(join(dir, `${slug(w.name)}-floor.png`));
    await capture(page, pw, files.at(-1), n, gap, proj ? 110 : 0.045, `${w.name} · horror floor (${SURF[floor?.surface] ?? '?'})`);
    const zs = (await pw('h => h.zombies()')).filter(z => !z.dead && z.visible);
    const me = await pw('h => h.state()');
    zs.sort((a, b) => Math.hypot(a.pos.x - me.pos.x, a.pos.z - me.pos.z) - Math.hypot(b.pos.x - me.pos.x, b.pos.z - me.pos.z));
    if (zs.length) {
      await pw('(h, id) => h.aimAtZombie(id, "body")', zs[0].id);
      await sleep(150);
      files.push(join(dir, `${slug(w.name)}-zombie.png`));
      await capture(page, pw, files.at(-1), n, gap, proj ? 110 : 0.045, `${w.name} · horror zombie`);
    }
    const s = join(dir, `strip-${slug(w.name)}.png`);
    strip(files, s);
    strips.push(s);
    log(`horror ${w.name}: wall surface ${wall?.surface} floor surface ${floor?.surface} zombies ${zs.length}`);
  }
  for (let i = 0; i < strips.length; i += 6) sheet(strips.slice(i, i + 6), join(OUT, `horror-sheet-${String(i / 6 + 1).padStart(2, '0')}.png`), 1920);
}

async function videoPart() {
  const vdir = join(OUT, 'video-tmp');
  rmSync(vdir, { recursive: true, force: true });
  mkdirSync(vdir, { recursive: true });
  const { context, page } = await launch(vdir);
  await page.goto(`${BASE}/range.html?e2e=1&quality=${QUALITY}&scale=1`);
  await page.waitForFunction(() => window.__range && window.__range.ready, null, { timeout: 180000 });
  await page.addStyleTag({ content: HIDE_RANGE_UI });
  const rg = caller(page, '__range');
  const keys = (process.env.VFX_VIDEO || 'starter:minigun,starter:icestaff,starter:hammer,starter:wyvern,starter:croc,preset:launcher,forge:ectoplasm-ghost-pistol,forge:plague-beak-crossbow').split(',');
  for (const k of keys) {
    if (!(await rg('(h, k) => h.equip(k)', k))) continue;
    await sleep(300);
    await rg('h => { h.resetTargets(); h.zombie(true); h.stand(8.5, -37, 0); h.aimAt("zombie", "body"); }');
    for (let i = 0; i < 8; i++) {
      await rg('h => { h.refill(); return h.fire(); }').catch(() => undefined);
      await sleep(140);
    }
    await rg('h => { h.stand(9, -20, -Math.PI / 2); }');
    for (let i = 0; i < 6; i++) {
      await rg('h => { h.refill(); return h.fire(); }').catch(() => undefined);
      await sleep(140);
    }
  }
  await context.close();
  const f = readdirSync(vdir).find(x => x.endsWith('.webm'));
  if (f) renameSync(join(vdir, f), join(OUT, 'vfx-range.webm'));
  rmSync(vdir, { recursive: true, force: true });
}

async function main() {
  log(`vfx gallery -> ${OUT} from ${BASE}, quality ${QUALITY}, parts ${[...PARTS].join(',')}`);
  if (PARTS.has('range')) await rangePart();
  if (PARTS.has('horror')) await horrorPart();
  if (PARTS.has('video')) await videoPart();
}

main()
  .catch(e => {
    log(`FAILED ${e.stack || e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const b of browsers) await b.close().catch(() => undefined);
    if (stdb) await stopChild(stdb).catch(() => undefined);
    rmSync(dataDir, { recursive: true, force: true });
  });
