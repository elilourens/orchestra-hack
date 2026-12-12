#!/usr/bin/env node
import { createWriteStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { launchArgs, GL_MODE } from './lib/e2e-common.mjs';
import { freePort, publishLocal, startLocal, stopChild, waitReady } from './lib/spacetime.mjs';
import { repoRoot, startProc, stopProc, waitHttp } from './lib/procs.mjs';

const OUT = process.env.VFX_OUT || join(homedir(), 'Desktop', 'orchestra-hack-e2e', 'vfx');
const MAP = process.env.VFX_MAP || 'corgi-horror';
const DB = 'oh-vfx-bench';
const VIEW = { width: 1280, height: 720 };
const WARM_MS = Number(process.env.VFX_WARM_MS || 4000);
const RUN_MS = Number(process.env.VFX_RUN_MS || 12000);
const REPEATS = Number(process.env.VFX_REPEATS || 2);
const QUALITIES = (process.env.VFX_QUALITIES || 'low,high').split(',');
const DISTS = (process.env.VFX_DISTS || `after=${join(repoRoot, 'client', 'dist')}`).split(',').map(s => {
  const [label, dir] = s.split('=');
  return { label, dir };
});

mkdirSync(OUT, { recursive: true });
const logPath = join(OUT, 'bench.log');
writeFileSync(logPath, '');
const t0 = Date.now();
const procs = [];
const browsers = [];
let stdb = null;
const dataDir = mkdtempSync(join(tmpdir(), 'oh-vfx-bench-'));

function log(msg) {
  const line = `[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${msg}`;
  console.log(line);
  createWriteStream(logPath, { flags: 'a' }).end(line + '\n');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function pw(page, expr, arg) {
  return page.evaluate(([e, a]) => new Function('pw', 'arg', `return (${e})(pw, arg);`)(window.__pw, a), [expr, arg]);
}

async function open(base, name, spawn, quality, scale) {
  const b = await chromium.launch({ headless: true, args: [...launchArgs(), '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
  browsers.push(b);
  const page = await (await b.newContext({ viewport: VIEW })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`${base}&map=${MAP}&name=${name}&spawn=${spawn}&mode=mixed&quality=${quality}&scale=${scale}`);
  await page.waitForFunction(() => !!window.__pw && window.__pw.ready === true, null, { timeout: 240000, polling: 250 });
  return { b, page, errors };
}

async function pickWeapon(page, names) {
  const ws = await pw(page, 'pw => pw.weapons()');
  for (const n of names) {
    const w = ws.find(x => x.name.toLowerCase().includes(n));
    if (w) return w;
  }
  return ws.find(x => x.stats.auto) ?? ws[0];
}

async function startFiring(page) {
  await page.evaluate(() => {
    const h = window.__pw;
    window.__benchStop = false;
    let n = 0;
    const loop = async () => {
      if (window.__benchStop) return;
      if (n++ % 6 === 0) {
        const s = h.state();
        const zs = h.zombies().filter(z => !z.dead && z.visible);
        zs.sort((a, b) => Math.hypot(a.pos.x - s.pos.x, a.pos.z - s.pos.z) - Math.hypot(b.pos.x - s.pos.x, b.pos.z - s.pos.z));
        if (zs.length) h.aimAtZombie(zs[0].id, n % 12 === 0 ? 'head' : 'body');
        else h.look(s.yaw + 0.4, -0.05);
      }
      await h.fire().catch(() => undefined);
      setTimeout(loop, 40);
    };
    void loop();
  });
}

async function stopFiring(page) {
  await page.evaluate(() => {
    window.__benchStop = true;
  });
}

async function runOne(dist, quality, rep) {
  await publishLocal({ port: stdbPort, db: DB, modulePath: join(repoRoot, 'server'), clear: true });
  const base = `http://127.0.0.1:${dist.port}/harness.html?e2e=1&stdb=ws://127.0.0.1:${stdbPort}&db=${DB}`;
  const bot = await open(base, 'Bot', 1, 'low', 0.5);
  const m = await open(base, 'Bench', 0, quality, 1);
  const weapon = await pickWeapon(m.page, ['minigun', 'smg', 'rifle']);
  const botWeapon = await pickWeapon(bot.page, ['shotgun', 'espresso', 'pistol']);
  await pw(m.page, '(pw, id) => pw.equip(id)', weapon.id);
  await pw(bot.page, '(pw, id) => pw.equip(id)', botWeapon.id);
  const deadline = Date.now() + 60000;
  let zs = [];
  while (Date.now() < deadline) {
    zs = (await pw(m.page, 'pw => pw.zombies()')).filter(z => !z.dead);
    if (zs.length >= 3) break;
    await sleep(500);
  }
  await startFiring(m.page);
  await startFiring(bot.page);
  await sleep(WARM_MS);
  await pw(m.page, 'pw => pw.resetFrameStats()');
  await sleep(RUN_MS);
  const fs = await pw(m.page, 'pw => pw.frameStats()');
  const st = await pw(m.page, 'pw => pw.state()');
  const vfx = await pw(m.page, 'pw => (pw.vfx ? pw.vfx() : null)');
  await stopFiring(m.page);
  await stopFiring(bot.page);
  const res = {
    dist: dist.label,
    quality,
    rep,
    weapon: weapon.name,
    botWeapon: botWeapon.name,
    zombies: zs.length,
    fps: +fs.fps.toFixed(1),
    avgMs: +fs.avgMs.toFixed(2),
    p95Ms: +fs.p95Ms.toFixed(2),
    p5Fps: fs.p95Ms > 0 ? +(1000 / fs.p95Ms).toFixed(1) : 0,
    samples: fs.samples,
    renderScale: st.renderScale,
    calls: st.render.calls,
    triangles: st.render.triangles,
    programs: st.render.programs,
    vfx,
    errors: [...m.errors, ...bot.errors].slice(0, 5),
  };
  log(`${dist.label} ${quality} #${rep}: ${res.fps} fps avg (${res.avgMs} ms, p95 ${res.p95Ms} ms), ${res.calls} calls, ${res.zombies} zombies, weapon ${res.weapon}${vfx ? `, live particles ${vfx.additive}+${vfx.alpha}, decals ${vfx.decals}` : ''}`);
  for (const x of [m, bot]) {
    await x.b.close().catch(() => undefined);
    browsers.splice(browsers.indexOf(x.b), 1);
  }
  return res;
}

let stdbPort = 0;

async function main() {
  log(`vfx bench: ${GL_MODE} rendering, map ${MAP}, ${RUN_MS} ms per run, ${REPEATS} repeats, qualities ${QUALITIES.join('/')}, dists ${DISTS.map(d => d.label).join('/')}`);
  stdbPort = await freePort();
  stdb = startLocal({ port: stdbPort, dataDir, logStream: createWriteStream(join(OUT, 'bench-processes.log'), { flags: 'a' }) });
  await waitReady(stdbPort);
  const viteJs = join(repoRoot, 'client', 'node_modules', 'vite', 'bin', 'vite.js');
  for (const d of DISTS) {
    d.port = await freePort();
    procs.push(startProc(`preview-${d.label}`, process.execPath, [viteJs, 'preview', '--outDir', d.dir, '--port', String(d.port), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], { cwd: join(repoRoot, 'client'), env: { CLIENT_HOST: '127.0.0.1' }, logFile: join(OUT, 'bench-processes.log') }));
    await waitHttp(`http://127.0.0.1:${d.port}/harness.html`, 30000);
  }
  const results = [];
  for (let rep = 1; rep <= REPEATS; rep++) for (const q of QUALITIES) for (const d of DISTS) results.push(await runOne(d, q, rep));
  const summary = {};
  for (const r of results) {
    const k = `${r.dist}/${r.quality}`;
    const s = (summary[k] ??= { runs: 0, fps: 0, avgMs: 0, p95Ms: 0, calls: 0 });
    s.runs++;
    s.fps += r.fps;
    s.avgMs += r.avgMs;
    s.p95Ms += r.p95Ms;
    s.calls += r.calls;
  }
  for (const s of Object.values(summary)) {
    s.fps = +(s.fps / s.runs).toFixed(1);
    s.avgMs = +(s.avgMs / s.runs).toFixed(2);
    s.p95Ms = +(s.p95Ms / s.runs).toFixed(2);
    s.calls = Math.round(s.calls / s.runs);
  }
  writeFileSync(join(OUT, 'bench.json'), JSON.stringify({ gl: GL_MODE, map: MAP, runMs: RUN_MS, results, summary }, null, 2));
  log(`summary ${JSON.stringify(summary)}`);
}

main()
  .catch(e => {
    log(`FAILED ${e.stack || e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const b of browsers) await b.close().catch(() => undefined);
    for (const p of procs) await stopProc(p).catch(() => undefined);
    if (stdb) await stopChild(stdb).catch(() => undefined);
    rmSync(dataDir, { recursive: true, force: true });
  });
